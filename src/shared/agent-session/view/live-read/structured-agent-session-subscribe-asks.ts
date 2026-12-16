import type { AgentSessionTextAppendCapabilities } from './agent-session-text-append'
import { agentSessionReadInvalidArgument } from '../../failures/structured-agent-session-read-refusal'
import {
  createLiveTextViewerReport,
  type StructuredAgentSessionLiveTextViewer
} from './structured-agent-session-live-text-viewer'
import {
  createPromptSuggestionComposerReport,
  type StructuredAgentSessionPromptSuggestionComposer
} from './structured-agent-session-prompt-suggestion-composer'

export type StructuredAgentSessionSubscribeCapabilities =
  Partial<AgentSessionTextAppendCapabilities> & {
    /** This reader shows prompt suggestions, so the host keeps generating them while it reads. */
    promptSuggestions?: 1
    /** This reader takes live text only while it says it is shown; this is whether it is now. */
    liveTextViewer?: { id: string; shown: boolean; seq: number }
    /** Whether this reader's composer is empty when subscribing with prompt-suggestion fallback. */
    promptSuggestionComposer?: { id: string; empty: boolean; seq: number }
  }

type StructuredAgentSessionSubscribeAsk = {
  textAppend: AgentSessionTextAppendCapabilities | null
  capabilities?: StructuredAgentSessionSubscribeCapabilities
}

/** What each open of one read asks the host for, and what earlier opens learned it refuses. */
export function createStructuredAgentSessionSubscribeAsks(asks: {
  textAppend?:
    | Promise<AgentSessionTextAppendCapabilities | null>
    | AgentSessionTextAppendCapabilities
  promptSuggestions?: Promise<boolean> | boolean
  /** A reader that tells the host when it is shown gets live text only then; without one, saves. */
  liveTextViewer?: StructuredAgentSessionLiveTextViewer
  promptSuggestionComposer?: StructuredAgentSessionPromptSuggestionComposer
}) {
  const viewer = createLiveTextViewerReport(asks.liveTextViewer)
  const composer = createPromptSuggestionComposerReport(asks.promptSuggestionComposer)
  // A refused append means the two sides disagree; later streams take whole items so it cannot loop.
  let appendsRefused = false
  // A host replaced by an older build refuses the capabilities param; later opens send none.
  let paramRefused = false
  let sent = false
  const settle = (
    textAppend: AgentSessionTextAppendCapabilities | null,
    promptSuggestions: boolean,
    liveTextViewer: boolean,
    promptSuggestionComposer: boolean
  ): StructuredAgentSessionSubscribeAsk => {
    const opened = viewer.opening(liveTextViewer)
    const openedComposer = composer.opening(promptSuggestions && promptSuggestionComposer)
    const capabilities: StructuredAgentSessionSubscribeCapabilities = {
      ...textAppend,
      ...(promptSuggestions ? { promptSuggestions: 1 } : {}),
      ...(opened ? { liveTextViewer: { id: viewer.id, ...opened } } : {}),
      ...(openedComposer
        ? { promptSuggestionComposer: { id: composer.id, ...openedComposer } }
        : {})
    }
    sent = Object.keys(capabilities).length > 0
    return { textAppend, ...(sent ? { capabilities } : {}) }
  }
  return {
    /** The open's first frame: its stream is registered, so the viewer's changes reach it. */
    registered: (): void => {
      viewer.registered()
      composer.registered()
    },
    dispose: (): void => {
      viewer.dispose()
      composer.dispose()
    },
    refuseAppends: (): void => {
      appendsRefused = true
    },
    /** Called with the failure of the latest open only. */
    refuseOn: (error: unknown): void => {
      paramRefused ||= sent && agentSessionReadInvalidArgument(error)
    },
    /** Answers at once when nothing needs checking, so a local read subscribes in the same turn.
     *  A failed support check asks for nothing; it must not keep the transcript closed. */
    read: (): StructuredAgentSessionSubscribeAsk | Promise<StructuredAgentSessionSubscribeAsk> => {
      const textAppend =
        asks.textAppend && !appendsRefused && !paramRefused ? asks.textAppend : null
      const promptSuggestions = !paramRefused && (asks.promptSuggestions ?? false)
      const liveTextViewer = !paramRefused && (asks.liveTextViewer?.supported ?? false)
      const promptSuggestionComposer =
        !paramRefused && (asks.promptSuggestionComposer?.supported ?? false)
      if (
        !(textAppend instanceof Promise) &&
        typeof promptSuggestions === 'boolean' &&
        typeof liveTextViewer === 'boolean' &&
        typeof promptSuggestionComposer === 'boolean'
      ) {
        return settle(textAppend, promptSuggestions, liveTextViewer, promptSuggestionComposer)
      }
      sent = false
      return Promise.all([
        textAppend instanceof Promise ? textAppend.catch(() => null) : textAppend,
        Promise.resolve(promptSuggestions).catch(() => false),
        Promise.resolve(liveTextViewer).catch(() => false),
        Promise.resolve(promptSuggestionComposer).catch(() => false)
      ]).then(([append, suggestions, shows, empty]) => settle(append, suggestions, shows, empty))
    }
  }
}
