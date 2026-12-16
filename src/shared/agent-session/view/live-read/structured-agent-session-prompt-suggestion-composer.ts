import { createSequencedBooleanReport } from './structured-agent-session-live-text-viewer'

/** Reports composer emptiness transitions so fallback prompt suggestions pause when the user types. */
export type StructuredAgentSessionPromptSuggestionComposer = {
  supported: Promise<boolean> | boolean
  empty: () => boolean
  subscribeEmpty: (changed: () => void) => () => void
  setEmpty: (viewerId: string, empty: boolean, seq: number) => Promise<unknown>
}

export function createPromptSuggestionComposerReport(
  composer: StructuredAgentSessionPromptSuggestionComposer | undefined
) {
  const report = createSequencedBooleanReport(
    composer
      ? {
          read: composer.empty,
          subscribe: composer.subscribeEmpty,
          send: composer.setEmpty
        }
      : undefined
  )
  return {
    id: report.id,
    opening: (asksComposer: boolean): { empty: boolean; seq: number } | undefined => {
      const opened = report.opening(asksComposer)
      return opened ? { empty: opened.value, seq: opened.seq } : undefined
    },
    registered: report.registered,
    dispose: report.dispose
  }
}
