import { defineMethod } from '../../../core'
import { PromptSuggestionComposerEmptyParams } from '../../../../../../shared/rpc-contract/structured-agent-session/structured-agent-session-subscribe-params'
import {
  promptSuggestionComposerKey,
  setPromptSuggestionComposerEmpty
} from './structured-agent-session-prompt-suggestion-composers'

/** Reports composer empty/non-empty transitions for prompt-suggestion fallback gating. */
export const STRUCTURED_AGENT_SESSION_PROMPT_SUGGESTION_COMPOSER_METHOD = defineMethod({
  name: 'agentSession.promptSuggestionComposerEmpty',
  permission: 'workspace',
  share: 'not-shared',
  params: PromptSuggestionComposerEmptyParams,
  handler: (params) => {
    setPromptSuggestionComposerEmpty(
      promptSuggestionComposerKey(params.sessionId, params.viewerId),
      params.empty,
      params.seq
    )
    return { ok: true as const }
  }
})
