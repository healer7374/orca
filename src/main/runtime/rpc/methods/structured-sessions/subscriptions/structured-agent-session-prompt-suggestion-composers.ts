import { createSequencedBooleanSubscriptionRegistry } from './structured-agent-session-live-text-viewers'

const promptSuggestionComposers = createSequencedBooleanSubscriptionRegistry()

export const promptSuggestionComposerKey = promptSuggestionComposers.key
export const registerPromptSuggestionComposer = promptSuggestionComposers.register
export const setPromptSuggestionComposerEmpty = promptSuggestionComposers.set
