import type {
  AgentSessionPromptSuggestion,
  AgentSessionStatusSummary
} from '../../../../shared/agent-session/agent-session-wire'
import type { AgentSessionAccountHome } from '../../../../shared/agent-session/lifecycle/accounts/agent-session-account-home'
import type { AgentSessionRecord } from '../../../../shared/agent-session/lifecycle/agent-session-record'
import type { TuiAgent } from '../../../../shared/agent-launch/catalog/tui-agent'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { GlobalSettings } from '../../../../shared/settings/global-settings-types'
import { LOCAL_COMMIT_MESSAGE_HOST_KEY } from '../../../../shared/source-control/ai/generation/commit-message-host-key'
import {
  renderPromptSuggestionPrompt,
  type PromptSuggestionContext
} from '../../../../shared/source-control/ai/generation/prompt-suggestion-generation'
import { normalizeSourceControlActionRecipe } from '../../../../shared/source-control/ai/recipes/source-control-ai-actions'
import { normalizeSourceControlAiSettings } from '../../../../shared/source-control/ai/settings/source-control-ai-settings'
import { resolveSourceControlActionRecipe } from '../../../../shared/source-control/ai/source-control-ai-operation-policy'
import type { ResolvedSourceControlAiGenerationParams } from '../../../../shared/source-control/ai/source-control-ai-operation-resolution'
import type { CommitMessageGenerationTarget } from '../../../text-generation/source-control-text-generation-types'

export const NATIVE_PROMPT_SUGGESTION_AGENTS = new Set<string>(['claude', 'codex'])

// These save every CLI run in the user's own history; require an explicit auxiliary recipe instead.
const HISTORY_SAVING_CHAT_AGENTS = new Set<string>([
  'copilot',
  'kimi',
  'cursor',
  'hermes',
  'kiro',
  'goose',
  'aug',
  'kilo',
  'mimo-code',
  'gemini',
  'droid',
  'qwen-code',
  'cline',
  'devin',
  'codebuddy',
  'dsh',
  'qoder-cn'
])

export type PromptSuggestionFallbackDeps = {
  getSettings: () => Partial<
    Pick<
      GlobalSettings,
      | 'nativeChatPromptSuggestions'
      | 'nativeChatPromptSuggestionsFallback'
      | 'defaultTuiAgent'
      | 'disabledTuiAgents'
      | 'agentCmdOverrides'
      | 'commitMessageAi'
      | 'sourceControlAi'
    >
  >
  getRecord: (sessionId: string) =>
    | (Pick<AgentSessionRecord, 'sessionId' | 'provider' | 'accountHome'> & {
        location?: Pick<AgentSessionRecord['location'], 'wslDistro'>
      })
    | undefined
  isBotHome?: (workspaceId: string) => boolean
  isWanted: (sessionId: string) => boolean
  isFallbackWanted: (sessionId: string) => boolean
  publishFallback: (sessionId: string, suggestion: AgentSessionPromptSuggestion) => void
  clearFallback?: (sessionId: string) => void
  resolveWorkspace: (
    workspaceId: string
  ) => Promise<{ path: string; executionHostId: ExecutionHostId }>
  resolveTarget: (
    workspaceId: string,
    workspacePath: string,
    agentId: TuiAgent | 'custom'
  ) => Promise<CommitMessageGenerationTarget | null>
  generateWithAdapter: (input: {
    agent: AgentSessionRecord['provider']
    accountHome: AgentSessionAccountHome
    prompt: string
    shouldExecute?: () => boolean
    signal?: AbortSignal
  }) => Promise<string | null>
  generateWithTextAgent: (input: {
    context: PromptSuggestionContext
    params: ResolvedSourceControlAiGenerationParams
    target: CommitMessageGenerationTarget
    shouldExecute?: () => boolean
  }) => Promise<string | null | { suggestion: string | null; canceled?: boolean }>
  cancelTextGeneration?: (cwd: string, laneId: string) => void
  onWarn?: (message: string, context: Record<string, unknown>) => void
}

export async function generateFallbackPromptSuggestionOutput(input: {
  deps: PromptSuggestionFallbackDeps
  summary: AgentSessionStatusSummary
  record: NonNullable<ReturnType<PromptSuggestionFallbackDeps['getRecord']>>
  workspacePath: string
  token: number
  signal: AbortSignal
  isStillValid: () => boolean
  context: PromptSuggestionContext
}): Promise<{ raw: string | null; canceled: boolean; attempted: boolean }> {
  const { deps, summary, record, workspacePath, token, signal, isStillValid, context } = input
  const currentSettings = deps.getSettings()
  const recipe = resolveSourceControlActionRecipe({
    settings: currentSettings,
    actionId: 'promptSuggestion'
  })
  const useChatAgent = !recipe.agentId && !recipe.agentArgs?.trim()

  if (useChatAgent && (record.provider === 'antigravity' || record.provider === 'grok')) {
    if (!recipe.commandInputTemplate?.trim()) {
      return { raw: null, canceled: false, attempted: true }
    }
    const raw = await deps.generateWithAdapter({
      agent: record.provider,
      accountHome: record.accountHome,
      prompt: renderPromptSuggestionPrompt(context, recipe),
      shouldExecute: isStillValid,
      signal
    })
    return { raw, canceled: false, attempted: true }
  }

  if (useChatAgent && HISTORY_SAVING_CHAT_AGENTS.has(record.provider)) {
    return { raw: null, canceled: false, attempted: true }
  }

  const { resolveCommitMessageSettings } =
    await import('../../../text-generation/commit-message-text-generation')
  const source = normalizeSourceControlAiSettings(
    currentSettings.sourceControlAi,
    currentSettings.commitMessageAi
  )
  const effectiveSettings = useChatAgent
    ? {
        ...currentSettings,
        sourceControlAi: {
          ...source,
          actions: {
            ...source.actions,
            promptSuggestion: normalizeSourceControlActionRecipe({
              ...recipe,
              agentId: record.provider
            })
          }
        }
      }
    : currentSettings
  const resolved = resolveCommitMessageSettings(
    effectiveSettings,
    LOCAL_COMMIT_MESSAGE_HOST_KEY,
    'promptSuggestion',
    null
  )
  if (!resolved.ok) {
    return { raw: null, canceled: false, attempted: true }
  }
  const resolvedTarget = await deps.resolveTarget(
    summary.workspaceId,
    workspacePath,
    resolved.params.agentId
  )
  if (!resolvedTarget || !isStillValid()) {
    return { raw: null, canceled: true, attempted: false }
  }
  const laneId = `${summary.sessionId}:${token}`
  const target: CommitMessageGenerationTarget =
    resolvedTarget.kind === 'local' ? { ...resolvedTarget, laneId } : resolvedTarget
  const cancelTextRun =
    target.kind === 'local' ? () => deps.cancelTextGeneration?.(target.cwd, laneId) : undefined
  if (cancelTextRun) {
    signal.addEventListener('abort', cancelTextRun, { once: true })
  }
  try {
    const textResult = await deps.generateWithTextAgent({
      context,
      params: resolved.params,
      target,
      shouldExecute: isStillValid
    })
    const normalized =
      textResult !== null && typeof textResult === 'object'
        ? textResult
        : { suggestion: textResult, canceled: false }
    return { raw: normalized.suggestion, canceled: Boolean(normalized.canceled), attempted: true }
  } finally {
    if (cancelTextRun) {
      signal.removeEventListener('abort', cancelTextRun)
    }
  }
}
