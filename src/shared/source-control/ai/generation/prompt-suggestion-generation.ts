import { PROMPT_SUGGESTION_PROMPT_OPENING } from '../../../text-generation/text-task-prompt-openings'
import { sliceAtCodeUnitLimit } from '../../../text/surrogate-safe-text-slice'
import { renderSourceControlActionCommandTemplate } from '../recipes/source-control-ai-actions'
import { cleanGeneratedCommitMessage } from './commit-message-agent-output'

export type PromptSuggestionContext = {
  lastUserPrompt: string
  lastAssistantMessage: string
}

const MAX_TURN_CONTEXT_LENGTH = 2000
const MAX_SUGGESTION_LENGTH = 160

export const PROMPT_SUGGESTION_NO_PREDICTION = 'NO_PREDICTION'

const REJECTED_SUGGESTION_TOKENS = new Set([
  'none',
  'no_prediction',
  'no prediction',
  'no_suggestion',
  'no suggestion',
  'n/a',
  'null'
])

export const PROMPT_SUGGESTION_TASK_INSTRUCTION =
  'This is a prompt-suggestion task. Do not edit files, run commands, use tools, or execute the suggested prompt.'

export function promptSuggestionTaskPrompt(prompt: string): string {
  return prompt.trimEnd().endsWith(PROMPT_SUGGESTION_TASK_INSTRUCTION)
    ? prompt
    : `${prompt}\n\n${PROMPT_SUGGESTION_TASK_INSTRUCTION}`
}

export function clampPromptSuggestionContext(
  context: PromptSuggestionContext
): PromptSuggestionContext {
  return {
    lastUserPrompt: sliceAtCodeUnitLimit(context.lastUserPrompt.trim(), MAX_TURN_CONTEXT_LENGTH),
    lastAssistantMessage: sliceAtCodeUnitLimit(
      context.lastAssistantMessage.trim(),
      MAX_TURN_CONTEXT_LENGTH
    )
  }
}

export function buildPromptSuggestionPrompt(
  context: PromptSuggestionContext,
  customPrompt = ''
): string {
  const clamped = clampPromptSuggestionContext(context)
  const basePrompt = `${PROMPT_SUGGESTION_PROMPT_OPENING}
Write ONE concise follow-up user prompt (under 14 words) in the user's language, from the user's first-person perspective.
Output only the prompt text itself, on one line, with no quotes, prefix labels, markdown, or explanation.
If there is no sensible follow-up (for example, the user said they are done), output ${PROMPT_SUGGESTION_NO_PREDICTION}.

User's last message:
${clamped.lastUserPrompt}

Assistant's reply:
${clamped.lastAssistantMessage}`
  const extra = customPrompt.trim()
  return promptSuggestionTaskPrompt(
    extra ? `${basePrompt}\n\nAdditional instructions:\n${extra}` : basePrompt
  )
}

export function renderPromptSuggestionPrompt(
  context: PromptSuggestionContext,
  recipe: { commandInputTemplate?: string; customPrompt?: string }
): string {
  const clamped = clampPromptSuggestionContext(context)
  const basePrompt = buildPromptSuggestionPrompt(clamped, recipe.customPrompt ?? '')
  return recipe.commandInputTemplate !== undefined
    ? promptSuggestionTaskPrompt(
        renderSourceControlActionCommandTemplate(recipe.commandInputTemplate, {
          basePrompt,
          lastUserPrompt: clamped.lastUserPrompt,
          lastAssistantMessage: clamped.lastAssistantMessage
        })
      )
    : basePrompt
}

function isJsonPayload(text: string): boolean {
  if (text[0] !== '{' && text[0] !== '[') {
    return false
  }
  try {
    JSON.parse(text)
    return true
  } catch {
    return false
  }
}

export function sanitizeGeneratedPromptSuggestion(raw: string): string | null {
  const cleaned = cleanGeneratedCommitMessage(raw)
  if (!cleaned || cleaned.startsWith('<think>') || cleaned.startsWith('◁think▷')) {
    return null
  }
  const firstLine = cleaned.split(/\r?\n/u).find((line) => line.trim().length > 0)
  if (!firstLine) {
    return null
  }
  let text = firstLine
    .trim()
    .replace(/^[-*\u2022\u25CF]\s+/u, '')
    .replace(
      /^(?:suggestion|next prompt|suggested prompt|follow-up|建议|下一步建议|推荐提示词)\s*[:：]\s*/iu,
      ''
    )
    .trim()
  for (;;) {
    const unwrapped = text
      .replace(/^("|'|`)(.*)\1$/u, '$2')
      .replace(/^\u201C(.*)\u201D$/u, '$1')
      .replace(/^\u2018(.*)\u2019$/u, '$1')
      .trim()
    if (unwrapped === text) {
      break
    }
    text = unwrapped
  }
  text = text.replace(/\s+/gu, ' ').trim()
  if (
    !text ||
    isJsonPayload(text) ||
    REJECTED_SUGGESTION_TOKENS.has(text.replace(/[.。]+$/u, '').toLowerCase())
  ) {
    return null
  }
  return sliceAtCodeUnitLimit(text, MAX_SUGGESTION_LENGTH).trim() || null
}
