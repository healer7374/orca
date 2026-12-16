import type {
  AgentSessionPromptSuggestion,
  AgentSessionSubscribeEvent
} from '../../../../../shared/agent-session/agent-session-wire'
import type { Subscriber } from './agent-session-subscribe-input'
import { emptyAgentSessionBatch } from './agent-session-empty-batch'
import { rememberLatestPerSession } from './structured-agent-session-activity-retention'

type PromptSuggestionDeliveryPort = {
  subscribers: (sessionId: string) => readonly Subscriber[]
  send: (subscriber: Subscriber, event: () => AgentSessionSubscribeEvent) => void
  now: () => number
  /** The session gained its first, or lost its last, subscriber that shows suggestions. */
  onInterestChanged: (sessionId: string, wanted: boolean) => void
  /** Fallback interest also requires an empty composer where reported. */
  onFallbackInterestChanged?: (sessionId: string, wanted: boolean) => void
  /** Called when a provider publishes a non-null native prompt suggestion. */
  onNativePublished?: (sessionId: string) => void
}

export type PromptSuggestionFallbackHostHooks = {
  fallbackInterestChanged: (sessionId: string, wanted: boolean) => void
  nativeSuggestionArrived: (sessionId: string) => void
  close: (sessionId: string) => void
  bindDelivery?: (delivery: AgentSessionPromptSuggestionDelivery) => void
}

/** Each session's latest suggestion, sent only to subscribers that show suggestions. */
export class AgentSessionPromptSuggestionDelivery {
  private readonly bySession = new Map<string, AgentSessionPromptSuggestion>()
  private readonly wanted = new Set<string>()
  private readonly fallbackWanted = new Set<string>()
  private readonly nativeSessions = new Set<string>()
  private readonly fallbackSessions = new Set<string>()

  constructor(private readonly port: PromptSuggestionDeliveryPort) {}

  isWanted(sessionId: string): boolean {
    return this.wanted.has(sessionId)
  }

  isFallbackWanted(sessionId: string): boolean {
    return this.fallbackWanted.has(sessionId)
  }

  publish(sessionId: string, suggestion: AgentSessionPromptSuggestion | null): void {
    if (suggestion) {
      this.nativeSessions.add(sessionId)
      this.fallbackSessions.delete(sessionId)
      this.port.onNativePublished?.(sessionId)
    } else {
      this.nativeSessions.delete(sessionId)
      this.fallbackSessions.delete(sessionId)
    }
    this.emitSuggestion(sessionId, suggestion)
  }

  /** Publishes an opt-in fallback suggestion unless the session already holds a native one. */
  publishFallback(sessionId: string, suggestion: AgentSessionPromptSuggestion): boolean {
    if (this.nativeSessions.has(sessionId)) {
      return false
    }
    this.fallbackSessions.add(sessionId)
    this.emitSuggestion(sessionId, suggestion)
    return true
  }

  /** Clears a previously published fallback suggestion without touching native predictions. */
  clearFallback(sessionId: string): void {
    if (this.nativeSessions.has(sessionId) || !this.fallbackSessions.has(sessionId)) {
      return
    }
    this.fallbackSessions.delete(sessionId)
    this.emitSuggestion(sessionId, null)
  }

  private emitSuggestion(sessionId: string, suggestion: AgentSessionPromptSuggestion | null): void {
    // A clear always goes out: a reader may hold one this map already evicted.
    if (suggestion && this.bySession.get(sessionId)?.id === suggestion.id) {
      return
    }
    rememberLatestPerSession(this.bySession, sessionId, suggestion)
    for (const subscriber of this.port.subscribers(sessionId)) {
      this.send(subscriber, suggestion)
    }
  }

  /** Restates the retained value after the opening frames; a resumed reader may hold a stale one. */
  opened(subscriber: Subscriber): void {
    this.send(subscriber, this.bySession.get(subscriber.sessionId) ?? null)
    this.reconcile(subscriber.sessionId)
  }

  /** Recounted from the live set, so a subscriber replaced under the same id cannot leave it stale. */
  reconcile(sessionId: string): void {
    const subscribers = this.port.subscribers(sessionId)
    const wanted = subscribers.some((subscriber) => subscriber.showsPromptSuggestions)
    if (wanted !== this.wanted.has(sessionId)) {
      if (wanted) {
        this.wanted.add(sessionId)
      } else {
        this.wanted.delete(sessionId)
      }
      this.port.onInterestChanged(sessionId, wanted)
    }
    const fallbackWanted = subscribers.some(
      (subscriber) =>
        subscriber.showsPromptSuggestions && subscriber.promptSuggestionComposerEmpty !== false
    )
    if (fallbackWanted !== this.fallbackWanted.has(sessionId)) {
      if (fallbackWanted) {
        this.fallbackWanted.add(sessionId)
      } else {
        this.fallbackWanted.delete(sessionId)
      }
      this.port.onFallbackInterestChanged?.(sessionId, fallbackWanted)
    }
  }

  private send(subscriber: Subscriber, suggestion: AgentSessionPromptSuggestion | null): void {
    if (!subscriber.showsPromptSuggestions) {
      return
    }
    const hostNow = this.port.now()
    this.port.send(subscriber, () => ({
      type: 'batch',
      sessionId: subscriber.sessionId,
      batch: emptyAgentSessionBatch(subscriber.cursor),
      fence: subscriber.fence,
      hostNow,
      promptSuggestion: suggestion
    }))
  }
}
