import { getStructuredAgentSessionHost } from '../../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { StructuredAgentSessionLogger } from '../../../native-chat/agent-session-wire/host/structured-agent-session-logger'
import type {
  AgentSessionPromptSuggestionDelivery,
  PromptSuggestionFallbackHostHooks
} from '../../../native-chat/agent-session-wire/publication/subscribers/agent-session-prompt-suggestion-delivery'
import { resolveGenerationTarget } from '../../../agent-hooks/first-work/first-work-generation-target'
import type { CommitMessageAgentEnvironmentResolvers } from '../../../text-generation/execution/commit-message-agent-environment'
import { cancelLocalGeneration } from '../../../text-generation/execution/source-control-generation-lanes'
import { generatePromptSuggestion } from '../../../text-generation/requests/prompt-suggestion-generation-request'
import {
  createPromptSuggestionFallbackController,
  type PromptSuggestionFallbackDeps
} from './prompt-suggestion-fallback-controller'

export function createStructuredPromptSuggestionFallback(
  getSettings: PromptSuggestionFallbackDeps['getSettings'],
  runtime: {
    resolveWorkspace: PromptSuggestionFallbackDeps['resolveWorkspace']
    getAgentEnvResolvers: () => CommitMessageAgentEnvironmentResolvers | undefined
    isBotHome?: (workspaceId: string) => boolean
  },
  logger: StructuredAgentSessionLogger
) {
  let delivery: AgentSessionPromptSuggestionDelivery | undefined
  const controller = createPromptSuggestionFallbackController({
    getSettings,
    getRecord: (sessionId) =>
      getStructuredAgentSessionHost()?.deps.store.getRecord(sessionId) ?? undefined,
    isBotHome: runtime.isBotHome,
    isWanted: (sessionId) => delivery?.isWanted(sessionId) ?? false,
    isFallbackWanted: (sessionId) => delivery?.isFallbackWanted(sessionId) ?? false,
    publishFallback: (sessionId, suggestion) => delivery?.publishFallback(sessionId, suggestion),
    clearFallback: (sessionId) => delivery?.clearFallback(sessionId),
    resolveWorkspace: runtime.resolveWorkspace,
    resolveTarget: (workspaceId, workspacePath, agentId) =>
      resolveGenerationTarget({ worktreeId: workspaceId, cwd: workspacePath }, agentId, {
        getAgentEnvResolvers: runtime.getAgentEnvResolvers,
        getGenerationRuntime: () => ({ kind: 'host' })
      }),
    generateWithAdapter: async (input) => {
      const generateText = getStructuredAgentSessionHost()?.deps.adapter.generateText
      return generateText ? generateText(input) : null
    },
    generateWithTextAgent: async (input) => {
      const result = await generatePromptSuggestion(input)
      if (result.success) {
        return { suggestion: result.suggestion }
      }
      if (!result.canceled) {
        logger.warn('Prompt suggestion generation failed', {
          scope: 'prompt-suggestion',
          error: result.error
        })
      }
      return { suggestion: null, canceled: result.canceled }
    },
    cancelTextGeneration: (cwd, laneId) => cancelLocalGeneration('prompt-suggestion', cwd, laneId),
    onWarn: (message, context) => logger.warn(message, { scope: 'prompt-suggestion', ...context })
  })

  const hostHooks: PromptSuggestionFallbackHostHooks = {
    fallbackInterestChanged: (sessionId, wanted) =>
      controller.fallbackInterestChanged(sessionId, wanted),
    nativeSuggestionArrived: (sessionId) => controller.nativeSuggestionArrived(sessionId),
    close: (sessionId) => controller.close(sessionId),
    bindDelivery: (bound) => {
      delivery = bound
    }
  }

  return {
    observeStatus: controller.observeStatus,
    hostHooks
  }
}
