import type { AgentSessionStatusSummary } from '../../../../shared/agent-session/agent-session-wire'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import { nativeChatUsesPromptSuggestionFallback } from '../../../../shared/native-chat/settings/native-chat-appearance-settings'
import { sanitizeGeneratedPromptSuggestion } from '../../../../shared/source-control/ai/generation/prompt-suggestion-generation'
import {
  NATIVE_PROMPT_SUGGESTION_AGENTS,
  generateFallbackPromptSuggestionOutput,
  type PromptSuggestionFallbackDeps
} from './prompt-suggestion-fallback-execution'

export type { PromptSuggestionFallbackDeps } from './prompt-suggestion-fallback-execution'

export function createPromptSuggestionFallbackController(deps: PromptSuggestionFallbackDeps) {
  const tokenBySession = new Map<string, number>()
  const abortBySession = new Map<string, AbortController>()
  const turnSequenceBySession = new Map<string, number>()
  const attemptedTurnBySession = new Map<string, string>()
  const inFlightTurnBySession = new Map<string, string>()
  const unreadSummaryBySession = new Map<string, AgentSessionStatusSummary>()

  const cancelInFlight = (sessionId: string): number => {
    abortBySession.get(sessionId)?.abort()
    abortBySession.delete(sessionId)
    const next = (tokenBySession.get(sessionId) ?? 0) + 1
    tokenBySession.set(sessionId, next)
    inFlightTurnBySession.delete(sessionId)
    return next
  }

  return {
    async observeStatus(summary: AgentSessionStatusSummary): Promise<void> {
      const { sessionId } = summary
      if (summary.status !== 'idle') {
        cancelInFlight(sessionId)
        turnSequenceBySession.set(sessionId, (turnSequenceBySession.get(sessionId) ?? 0) + 1)
        attemptedTurnBySession.delete(sessionId)
        unreadSummaryBySession.delete(sessionId)
        deps.clearFallback?.(sessionId)
        return
      }
      if (
        NATIVE_PROMPT_SUGGESTION_AGENTS.has(summary.agent) ||
        summary.turnOutcome !== 'success' ||
        !nativeChatUsesPromptSuggestionFallback(deps.getSettings()) ||
        deps.isBotHome?.(summary.workspaceId)
      ) {
        return
      }
      const lastUserPrompt = summary.latestPrompt.trim()
      const lastAssistantMessage = summary.lastAssistantMessage?.trim() ?? ''
      if (!lastUserPrompt || !lastAssistantMessage) {
        return
      }
      const turnSeq = turnSequenceBySession.get(sessionId) ?? 0
      const turnKey = `${turnSeq}\0${lastUserPrompt}\0${lastAssistantMessage}`
      if (
        attemptedTurnBySession.get(sessionId) === turnKey ||
        inFlightTurnBySession.get(sessionId) === turnKey
      ) {
        return
      }
      if (!deps.isWanted(sessionId)) {
        // Generate once when an interested reader returns to a settled chat with an empty composer.
        unreadSummaryBySession.set(sessionId, summary)
        return
      }
      if (!deps.isFallbackWanted(sessionId)) {
        // Composer already holds text while viewing: skip this turn so clearing it won't re-trigger on backspace.
        attemptedTurnBySession.set(sessionId, turnKey)
        return
      }
      const record = deps.getRecord(sessionId)
      if (
        !record ||
        NATIVE_PROMPT_SUGGESTION_AGENTS.has(record.provider) ||
        (record.location?.wslDistro !== null && record.location?.wslDistro !== undefined)
      ) {
        return
      }
      unreadSummaryBySession.delete(sessionId)
      const token = cancelInFlight(sessionId)
      const attemptAbort = new AbortController()
      abortBySession.set(sessionId, attemptAbort)
      inFlightTurnBySession.set(sessionId, turnKey)
      const isStillValid = (): boolean =>
        tokenBySession.get(sessionId) === token &&
        !attemptAbort.signal.aborted &&
        nativeChatUsesPromptSuggestionFallback(deps.getSettings()) &&
        deps.isFallbackWanted(sessionId)

      try {
        const workspace = await deps.resolveWorkspace(summary.workspaceId)
        if (!isStillValid() || workspace.executionHostId !== LOCAL_EXECUTION_HOST_ID) {
          return
        }
        const { raw, canceled, attempted } = await generateFallbackPromptSuggestionOutput({
          deps,
          summary,
          record,
          workspacePath: workspace.path,
          token,
          signal: attemptAbort.signal,
          isStillValid,
          context: { lastUserPrompt, lastAssistantMessage }
        })
        if (!isStillValid() || canceled) {
          if (attempted && !canceled && tokenBySession.get(sessionId) === token) {
            attemptedTurnBySession.set(sessionId, turnKey)
          }
          return
        }
        attemptedTurnBySession.set(sessionId, turnKey)
        const text = raw === null ? null : sanitizeGeneratedPromptSuggestion(raw)
        if (text) {
          deps.publishFallback(sessionId, { id: `fallback:${sessionId}:${token}`, text })
        }
      } catch (error) {
        if (!attemptAbort.signal.aborted && isStillValid()) {
          attemptedTurnBySession.set(sessionId, turnKey)
          deps.onWarn?.('Prompt suggestion fallback failed', { sessionId, error })
        }
      } finally {
        if (tokenBySession.get(sessionId) === token) {
          if (inFlightTurnBySession.get(sessionId) === turnKey) {
            inFlightTurnBySession.delete(sessionId)
          }
          if (abortBySession.get(sessionId) === attemptAbort) {
            abortBySession.delete(sessionId)
          }
        }
      }
    },

    fallbackInterestChanged(sessionId: string, wanted: boolean): void {
      if (!wanted) {
        const inFlightTurn = inFlightTurnBySession.get(sessionId)
        if (inFlightTurn && deps.isWanted(sessionId)) {
          // User typed while viewing the settled chat: do not re-trigger if they clear the draft.
          attemptedTurnBySession.set(sessionId, inFlightTurn)
        }
        cancelInFlight(sessionId)
        return
      }
      const unread = unreadSummaryBySession.get(sessionId)
      if (unread) {
        unreadSummaryBySession.delete(sessionId)
        void this.observeStatus(unread)
      }
    },

    nativeSuggestionArrived(sessionId: string): void {
      unreadSummaryBySession.delete(sessionId)
      const inFlightTurn = inFlightTurnBySession.get(sessionId)
      if (inFlightTurn) {
        attemptedTurnBySession.set(sessionId, inFlightTurn)
      }
      cancelInFlight(sessionId)
    },

    close(sessionId: string): void {
      cancelInFlight(sessionId)
      attemptedTurnBySession.delete(sessionId)
      turnSequenceBySession.delete(sessionId)
      unreadSummaryBySession.delete(sessionId)
    }
  }
}
