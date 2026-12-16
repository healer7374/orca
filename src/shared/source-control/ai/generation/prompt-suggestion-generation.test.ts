import { describe, expect, it } from 'vitest'
import { nativeChatUsesPromptSuggestionFallback } from '../../../native-chat/settings/native-chat-appearance-settings'
import {
  PROMPT_SUGGESTION_TASK_INSTRUCTION,
  buildPromptSuggestionPrompt,
  renderPromptSuggestionPrompt,
  sanitizeGeneratedPromptSuggestion
} from './prompt-suggestion-generation'

describe('nativeChatUsesPromptSuggestionFallback', () => {
  it('stays off by default and when main prompt suggestions are off', () => {
    expect(nativeChatUsesPromptSuggestionFallback(undefined)).toBe(false)
    expect(nativeChatUsesPromptSuggestionFallback({})).toBe(false)
    expect(
      nativeChatUsesPromptSuggestionFallback({
        nativeChatPromptSuggestions: false,
        nativeChatPromptSuggestionsFallback: true
      })
    ).toBe(false)
    expect(
      nativeChatUsesPromptSuggestionFallback({
        nativeChatPromptSuggestions: true,
        nativeChatPromptSuggestionsFallback: true
      })
    ).toBe(true)
  })
})

describe('renderPromptSuggestionPrompt', () => {
  it('keeps the read-only task instruction at the end of default and custom templates', () => {
    const context = {
      lastUserPrompt: 'Check why the CI workflow failed',
      lastAssistantMessage: 'Found a missing lockfile entry in web.'
    }
    const base = buildPromptSuggestionPrompt(context, 'Respond in Simplified Chinese')
    expect(base).toContain('Respond in Simplified Chinese')
    expect(base.trimEnd().endsWith(PROMPT_SUGGESTION_TASK_INSTRUCTION)).toBe(true)

    const custom = renderPromptSuggestionPrompt(context, {
      commandInputTemplate: 'User: {lastUserPrompt}\nAssistant: {lastAssistantMessage}'
    })
    expect(custom).toBe(
      `User: Check why the CI workflow failed\nAssistant: Found a missing lockfile entry in web.\n\n${PROMPT_SUGGESTION_TASK_INSTRUCTION}`
    )
  })

  it('clamps oversized turn text on a valid UTF-16 boundary', () => {
    const oversized = `${'a'.repeat(1_999)}😀 tail`
    const rendered = buildPromptSuggestionPrompt({
      lastUserPrompt: oversized,
      lastAssistantMessage: 'ok'
    })
    expect(rendered.isWellFormed()).toBe(true)
    expect(rendered).toContain(`${'a'.repeat(1_999)}\n\nAssistant's reply:`)
    expect(rendered).not.toContain('tail')
  })
})

describe('sanitizeGeneratedPromptSuggestion', () => {
  it('strips reasoning tags, prefixes, outer quotes, and extra whitespace', () => {
    expect(
      sanitizeGeneratedPromptSuggestion(
        '<think>Considering options</think>\n- Suggestion: "Run `pnpm tc:web` next"'
      )
    ).toBe('Run `pnpm tc:web` next')
    expect(
      sanitizeGeneratedPromptSuggestion(
        '下一步建议：‘请补充单元测试并重新构建’\nIgnored second line'
      )
    ).toBe('请补充单元测试并重新构建')
    expect(sanitizeGeneratedPromptSuggestion('◁think▷still thinking')).toBeNull()
    expect(sanitizeGeneratedPromptSuggestion('<think>unclosed reasoning')).toBeNull()
  })

  it('drops explicit no-prediction markers and JSON envelopes', () => {
    expect(sanitizeGeneratedPromptSuggestion('NO_PREDICTION')).toBeNull()
    expect(sanitizeGeneratedPromptSuggestion('NO_PREDICTION.')).toBeNull()
    expect(sanitizeGeneratedPromptSuggestion('None。')).toBeNull()
    expect(sanitizeGeneratedPromptSuggestion('no suggestion')).toBeNull()
    expect(sanitizeGeneratedPromptSuggestion('null')).toBeNull()
    expect(sanitizeGeneratedPromptSuggestion('{"suggestion": null}')).toBeNull()
    expect(sanitizeGeneratedPromptSuggestion('["Run tests"]')).toBeNull()
  })

  it('clamps suggestions to 160 code units', () => {
    const output = sanitizeGeneratedPromptSuggestion('x'.repeat(200))
    expect(output).toHaveLength(160)
  })
})
