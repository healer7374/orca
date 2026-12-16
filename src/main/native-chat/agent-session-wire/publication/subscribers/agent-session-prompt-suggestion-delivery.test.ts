import { describe, expect, it, vi } from 'vitest'
import type { AgentSessionSubscribeEvent } from '../../../../../shared/agent-session/agent-session-wire'
import type { Subscriber } from './agent-session-subscribe-input'
import { AgentSessionPromptSuggestionDelivery } from './agent-session-prompt-suggestion-delivery'

function makeSubscriber(
  id: string,
  options?: { showsPromptSuggestions?: boolean; promptSuggestionComposerEmpty?: boolean }
): Subscriber {
  return {
    id,
    sessionId: 's1',
    boundedFrames: false,
    emit: vi.fn(),
    cursor: { epoch: 'e1', sequence: 0 },
    fence: 1,
    showsPromptSuggestions: options?.showsPromptSuggestions ?? true,
    promptSuggestionComposerEmpty: options?.promptSuggestionComposerEmpty
  }
}

describe('AgentSessionPromptSuggestionDelivery', () => {
  it('separates reader interest from composer-empty fallback gating without dropping mobile clients', () => {
    const subscribers = new Map<string, Subscriber[]>()
    const interestChanges: boolean[] = []
    const fallbackChanges: boolean[] = []
    const delivery = new AgentSessionPromptSuggestionDelivery({
      subscribers: (sessionId) => subscribers.get(sessionId) ?? [],
      send: (subscriber, build) => subscriber.emit(build()),
      now: () => 100,
      onInterestChanged: (_sessionId, wanted) => interestChanges.push(wanted),
      onFallbackInterestChanged: (_sessionId, wanted) => fallbackChanges.push(wanted)
    })

    // Desktop reader with non-empty composer still keeps native interest true, while fallback waits.
    const desktop = makeSubscriber('desktop', {
      showsPromptSuggestions: true,
      promptSuggestionComposerEmpty: false
    })
    subscribers.set('s1', [desktop])
    delivery.reconcile('s1')
    expect(delivery.isWanted('s1')).toBe(true)
    expect(delivery.isFallbackWanted('s1')).toBe(false)
    expect(interestChanges).toEqual([true])
    expect(fallbackChanges).toEqual([])

    // Adding a legacy/mobile subscriber that omits promptSuggestionComposerEmpty activates fallback.
    const mobile = makeSubscriber('mobile', { showsPromptSuggestions: true })
    subscribers.set('s1', [desktop, mobile])
    delivery.reconcile('s1')
    expect(delivery.isFallbackWanted('s1')).toBe(true)
    expect(fallbackChanges).toEqual([true])

    // Removing mobile pauses fallback while desktop stays non-empty, leaving native wanted intact.
    subscribers.set('s1', [desktop])
    delivery.reconcile('s1')
    expect(delivery.isWanted('s1')).toBe(true)
    expect(delivery.isFallbackWanted('s1')).toBe(false)
    expect(interestChanges).toEqual([true])
    expect(fallbackChanges).toEqual([true, false])
  })

  it('never lets fallback overwrite or clear an active native prompt suggestion', () => {
    const emitted: { id: string; event: AgentSessionSubscribeEvent }[] = []
    const sub = makeSubscriber('viewer-1', {
      showsPromptSuggestions: true,
      promptSuggestionComposerEmpty: true
    })
    const onNativePublished = vi.fn()
    const delivery = new AgentSessionPromptSuggestionDelivery({
      subscribers: () => [sub],
      send: (subscriber, build) => emitted.push({ id: subscriber.id, event: build() }),
      now: () => 200,
      onInterestChanged: () => {},
      onNativePublished
    })

    expect(delivery.publishFallback('s1', { id: 'fb-1', text: 'Fallback guess' })).toBe(true)
    expect(emitted.at(-1)?.event).toMatchObject({
      promptSuggestion: { id: 'fb-1', text: 'Fallback guess' }
    })

    delivery.publish('s1', { id: 'native-1', text: 'Native Claude suggestion' })
    expect(onNativePublished).toHaveBeenCalledWith('s1')
    expect(emitted.at(-1)?.event).toMatchObject({
      promptSuggestion: { id: 'native-1', text: 'Native Claude suggestion' }
    })

    const countAfterNative = emitted.length
    expect(delivery.publishFallback('s1', { id: 'fb-2', text: 'Late fallback' })).toBe(false)
    delivery.clearFallback('s1')
    expect(emitted).toHaveLength(countAfterNative)

    delivery.publish('s1', null)
    expect(emitted.at(-1)?.event).toMatchObject({ promptSuggestion: null })
    expect(delivery.publishFallback('s1', { id: 'fb-3', text: 'After native cleared' })).toBe(true)
    expect(emitted.at(-1)?.event).toMatchObject({
      promptSuggestion: { id: 'fb-3', text: 'After native cleared' }
    })
  })
})
