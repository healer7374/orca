import { describe, expect, it, vi } from 'vitest'
import type { AgentSessionStatusSummary } from '../../../../shared/agent-session/agent-session-wire'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import { PROMPT_SUGGESTION_TASK_INSTRUCTION } from '../../../../shared/source-control/ai/generation/prompt-suggestion-generation'
import { getDefaultSourceControlAiSettings } from '../../../../shared/source-control/ai/settings/source-control-ai-settings'
import {
  createPromptSuggestionFallbackController,
  type PromptSuggestionFallbackDeps
} from './prompt-suggestion-fallback-controller'

function settledSummary(
  overrides: Partial<AgentSessionStatusSummary> = {}
): AgentSessionStatusSummary {
  return {
    sessionId: 'session-agy-1',
    workspaceId: 'ws-1',
    agent: 'antigravity',
    status: 'idle',
    updatedAt: 1,
    turnOutcome: 'success',
    latestPrompt: 'Explain the auth flow',
    lastAssistantMessage: 'Authentication runs through the session host token check.',
    ...overrides
  }
}

function setupHarness(options?: {
  settings?: ReturnType<PromptSuggestionFallbackDeps['getSettings']>
  record?: ReturnType<PromptSuggestionFallbackDeps['getRecord']>
  wanted?: boolean
  fallbackWanted?: boolean
  isBotHome?: boolean
}) {
  let settings: ReturnType<PromptSuggestionFallbackDeps['getSettings']> = {
    nativeChatPromptSuggestions: true,
    nativeChatPromptSuggestionsFallback: true,
    ...options?.settings
  }
  let wanted = options?.wanted ?? true
  let fallbackWanted = options?.fallbackWanted ?? true
  const published: { sessionId: string; id: string; text: string }[] = []
  const cleared: string[] = []
  const warned: string[] = []
  const canceledLanes: { cwd: string; laneId: string }[] = []

  const generateWithAdapter = vi.fn<PromptSuggestionFallbackDeps['generateWithAdapter']>(
    async () => 'Check token expiration handling'
  )
  const generateWithTextAgent = vi.fn<PromptSuggestionFallbackDeps['generateWithTextAgent']>(
    async () => 'Run unit tests for token check'
  )

  const controller = createPromptSuggestionFallbackController({
    getSettings: () => settings,
    getRecord: () =>
      options && 'record' in options
        ? options.record
        : {
            sessionId: 'session-agy-1',
            provider: 'antigravity',
            accountHome: { variable: 'GEMINI_HOME', path: '/tmp/gemini-home' },
            location: { wslDistro: null }
          },
    isBotHome: () => options?.isBotHome ?? false,
    isWanted: () => wanted,
    isFallbackWanted: () => fallbackWanted,
    publishFallback: (sessionId, suggestion) =>
      published.push({ sessionId, id: suggestion.id, text: suggestion.text }),
    clearFallback: (sessionId) => cleared.push(sessionId),
    resolveWorkspace: async () => ({
      path: '/repo',
      executionHostId: LOCAL_EXECUTION_HOST_ID
    }),
    resolveTarget: async (_workspaceId, cwd) => ({
      kind: 'local',
      cwd,
      env: {},
      laneId: 'unused'
    }),
    generateWithAdapter,
    generateWithTextAgent,
    cancelTextGeneration: (cwd, laneId) => canceledLanes.push({ cwd, laneId }),
    onWarn: (message) => warned.push(message)
  })

  return {
    controller,
    published,
    cleared,
    warned,
    canceledLanes,
    generateWithAdapter,
    generateWithTextAgent,
    setSettings: (next: ReturnType<PromptSuggestionFallbackDeps['getSettings']>) => {
      settings = next
    },
    setReaderState: (next: { wanted: boolean; fallbackWanted: boolean }) => {
      wanted = next.wanted
      fallbackWanted = next.fallbackWanted
    }
  }
}

describe('createPromptSuggestionFallbackController', () => {
  it('stays inactive when fallback is off or for Claude/Codex sessions', async () => {
    const offHarness = setupHarness({ settings: { nativeChatPromptSuggestionsFallback: false } })
    await offHarness.controller.observeStatus(settledSummary())
    expect(offHarness.generateWithAdapter).not.toHaveBeenCalled()

    const disabledMain = setupHarness({
      settings: {
        nativeChatPromptSuggestions: false,
        nativeChatPromptSuggestionsFallback: true
      }
    })
    await disabledMain.controller.observeStatus(settledSummary())
    expect(disabledMain.generateWithAdapter).not.toHaveBeenCalled()

    const claudeHarness = setupHarness({
      record: {
        sessionId: 'session-claude',
        provider: 'claude',
        accountHome: { variable: 'CLAUDE_CONFIG_DIR', path: '/tmp/claude' },
        location: { wslDistro: null }
      }
    })
    await claudeHarness.controller.observeStatus(
      settledSummary({ sessionId: 'session-claude', agent: 'claude' })
    )
    await claudeHarness.controller.observeStatus(
      settledSummary({ sessionId: 'session-codex', agent: 'codex' })
    )
    expect(claudeHarness.generateWithAdapter).not.toHaveBeenCalled()
    expect(claudeHarness.generateWithTextAgent).not.toHaveBeenCalled()
  })

  it('skips bot homes and WSL sessions', async () => {
    const botHarness = setupHarness({ isBotHome: true })
    await botHarness.controller.observeStatus(settledSummary())
    expect(botHarness.generateWithAdapter).not.toHaveBeenCalled()

    const wslHarness = setupHarness({
      record: {
        sessionId: 'session-agy-1',
        provider: 'antigravity',
        accountHome: { variable: 'GEMINI_HOME', path: '/tmp/gemini-home' },
        location: { wslDistro: 'Ubuntu' }
      }
    })
    await wslHarness.controller.observeStatus(settledSummary())
    expect(wslHarness.generateWithAdapter).not.toHaveBeenCalled()
  })

  it('generates once per settled Antigravity turn and deduplicates repeated idle notifications', async () => {
    const h = setupHarness()
    await h.controller.observeStatus(settledSummary())
    await h.controller.observeStatus(settledSummary())

    expect(h.generateWithAdapter).toHaveBeenCalledTimes(1)
    const call = h.generateWithAdapter.mock.calls[0]![0]
    expect(call.agent).toBe('antigravity')
    expect(call.prompt.trimEnd().endsWith(PROMPT_SUGGESTION_TASK_INSTRUCTION)).toBe(true)
    expect(call.signal?.aborted).toBe(false)
    expect(h.published).toEqual([
      {
        sessionId: 'session-agy-1',
        id: 'fallback:session-agy-1:1',
        text: 'Check token expiration handling'
      }
    ])
  })

  it('skips non-empty composers and does not re-trigger on backspace clearing', async () => {
    const h = setupHarness({ wanted: true, fallbackWanted: false })
    await h.controller.observeStatus(settledSummary())
    expect(h.generateWithAdapter).not.toHaveBeenCalled()

    // Clearing the draft while staying on the settled turn must not start generation on backspace.
    h.setReaderState({ wanted: true, fallbackWanted: true })
    h.controller.fallbackInterestChanged('session-agy-1', true)
    await Promise.resolve()
    expect(h.generateWithAdapter).not.toHaveBeenCalled()
  })

  it('aborts in-flight generation immediately when the user starts typing and discards late output', async () => {
    const h = setupHarness()
    const deferred = Promise.withResolvers<string | null>()
    let capturedSignal: AbortSignal | undefined
    h.generateWithAdapter.mockImplementationOnce(async ({ signal }) => {
      capturedSignal = signal
      return await deferred.promise
    })

    const run = h.controller.observeStatus(settledSummary())
    await vi.waitFor(() => expect(capturedSignal).toBeDefined())
    expect(capturedSignal?.aborted).toBe(false)

    // User types while still viewing the session -> fallback interest drops while wanted remains true.
    h.setReaderState({ wanted: true, fallbackWanted: false })
    h.controller.fallbackInterestChanged('session-agy-1', false)
    expect(capturedSignal?.aborted).toBe(true)

    deferred.resolve('Late suggestion that must be ignored')
    await run
    expect(h.published).toEqual([])

    // Deleting the typed draft must not re-trigger this turn either.
    h.setReaderState({ wanted: true, fallbackWanted: true })
    h.controller.fallbackInterestChanged('session-agy-1', true)
    await Promise.resolve()
    expect(h.generateWithAdapter).toHaveBeenCalledTimes(1)
  })

  it('cancels CLI text generation lanes and discards canceled responses', async () => {
    const h = setupHarness({
      settings: {
        nativeChatPromptSuggestions: true,
        nativeChatPromptSuggestionsFallback: true,
        sourceControlAi: {
          ...getDefaultSourceControlAiSettings(),
          actions: { promptSuggestion: { agentId: 'codex' } }
        }
      },
      record: {
        sessionId: 'session-gemini-1',
        provider: 'gemini',
        accountHome: { variable: 'GEMINI_HOME', path: '/tmp/gemini-home' },
        location: { wslDistro: null }
      }
    })
    const deferred = Promise.withResolvers<{ suggestion: string | null; canceled?: boolean }>()
    h.generateWithTextAgent.mockImplementationOnce(async () => await deferred.promise)

    const run = h.controller.observeStatus(
      settledSummary({ sessionId: 'session-gemini-1', agent: 'gemini' })
    )
    await vi.waitFor(() => expect(h.generateWithTextAgent).toHaveBeenCalledTimes(1))

    h.setReaderState({ wanted: false, fallbackWanted: false })
    h.controller.fallbackInterestChanged('session-gemini-1', false)
    expect(h.canceledLanes).toHaveLength(1)
    expect(h.canceledLanes[0]?.cwd).toBe('/repo')

    deferred.resolve({ suggestion: 'Should not publish', canceled: true })
    await run
    expect(h.published).toEqual([])
  })

  it('defers unread settled turns and triggers once when a reader returns with an empty composer', async () => {
    const h = setupHarness({ wanted: false, fallbackWanted: false })
    await h.controller.observeStatus(settledSummary())
    expect(h.generateWithAdapter).not.toHaveBeenCalled()

    h.setReaderState({ wanted: true, fallbackWanted: true })
    h.controller.fallbackInterestChanged('session-agy-1', true)
    await vi.waitFor(() => expect(h.published).toHaveLength(1))
    expect(h.generateWithAdapter).toHaveBeenCalledTimes(1)
  })

  it('clears fallback on a new working turn and regenerates even when prompt/reply text repeats', async () => {
    const h = setupHarness()
    await h.controller.observeStatus(settledSummary())
    expect(h.published).toHaveLength(1)

    await h.controller.observeStatus(settledSummary({ status: 'working', turnOutcome: undefined }))
    expect(h.cleared).toEqual(['session-agy-1'])

    h.generateWithAdapter.mockResolvedValueOnce('Run tests again')
    await h.controller.observeStatus(settledSummary())
    expect(h.generateWithAdapter).toHaveBeenCalledTimes(2)
    expect(h.published[1]?.text).toBe('Run tests again')
  })

  it('cancels in-flight fallback and suppresses publication when a native suggestion arrives', async () => {
    const h = setupHarness()
    const deferred = Promise.withResolvers<string | null>()
    let signal: AbortSignal | undefined
    h.generateWithAdapter.mockImplementationOnce(async (input) => {
      signal = input.signal
      return await deferred.promise
    })

    const run = h.controller.observeStatus(settledSummary())
    await vi.waitFor(() => expect(signal).toBeDefined())

    h.controller.nativeSuggestionArrived('session-agy-1')
    expect(signal?.aborted).toBe(true)

    deferred.resolve('Fallback suggestion')
    await run
    expect(h.published).toEqual([])
  })

  it('suppresses NO_PREDICTION without warnings and warns once on real errors without retry loop', async () => {
    const h = setupHarness()
    h.generateWithAdapter.mockResolvedValueOnce('NO_PREDICTION')
    await h.controller.observeStatus(settledSummary())
    await h.controller.observeStatus(settledSummary())
    expect(h.published).toEqual([])
    expect(h.warned).toEqual([])
    expect(h.generateWithAdapter).toHaveBeenCalledTimes(1)

    await h.controller.observeStatus(settledSummary({ status: 'working', turnOutcome: undefined }))
    h.generateWithAdapter.mockRejectedValueOnce(new Error('network boom'))
    await h.controller.observeStatus(
      settledSummary({ lastAssistantMessage: 'Second completed turn reply.' })
    )
    await h.controller.observeStatus(
      settledSummary({ lastAssistantMessage: 'Second completed turn reply.' })
    )
    expect(h.warned).toEqual(['Prompt suggestion fallback failed'])
    expect(h.generateWithAdapter).toHaveBeenCalledTimes(2)
  })

  it('blocks history-saving agents like gemini unless an explicit auxiliary recipe is configured', async () => {
    const defaultGemini = setupHarness({
      record: {
        sessionId: 'session-gemini',
        provider: 'gemini',
        accountHome: { variable: 'GEMINI_HOME', path: '/tmp/gemini-home' },
        location: { wslDistro: null }
      }
    })
    await defaultGemini.controller.observeStatus(
      settledSummary({ sessionId: 'session-gemini', agent: 'gemini' })
    )
    expect(defaultGemini.generateWithAdapter).not.toHaveBeenCalled()
    expect(defaultGemini.generateWithTextAgent).not.toHaveBeenCalled()

    const auxiliaryGemini = setupHarness({
      settings: {
        nativeChatPromptSuggestions: true,
        nativeChatPromptSuggestionsFallback: true,
        sourceControlAi: {
          ...getDefaultSourceControlAiSettings(),
          actions: { promptSuggestion: { agentId: 'claude' } }
        }
      },
      record: {
        sessionId: 'session-gemini',
        provider: 'gemini',
        accountHome: { variable: 'GEMINI_HOME', path: '/tmp/gemini-home' },
        location: { wslDistro: null }
      }
    })
    await auxiliaryGemini.controller.observeStatus(
      settledSummary({ sessionId: 'session-gemini', agent: 'gemini' })
    )
    expect(auxiliaryGemini.generateWithTextAgent).toHaveBeenCalledTimes(1)
    expect(auxiliaryGemini.published[0]?.text).toBe('Run unit tests for token check')
  })
})
