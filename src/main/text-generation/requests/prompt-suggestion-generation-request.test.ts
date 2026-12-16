import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ResolvedSourceControlAiGenerationParams } from '../../../shared/source-control/ai/source-control-ai-operation-resolution'
import type { CommitMessageGenerationTarget } from '../source-control-text-generation-types'

const runGenerationRequestMock = vi.fn()

vi.mock('../agent-generation-request', () => ({
  runGenerationRequest: (...args: unknown[]) => runGenerationRequestMock(...args)
}))

import { generatePromptSuggestion } from './prompt-suggestion-generation-request'

const PARAMS: ResolvedSourceControlAiGenerationParams = {
  agentId: 'codex',
  model: 'gpt-5',
  commandInputTemplate: '{basePrompt}'
}

const TARGET: CommitMessageGenerationTarget = {
  kind: 'local',
  cwd: '/repo',
  env: {}
}

describe('generatePromptSuggestion', () => {
  beforeEach(() => {
    runGenerationRequestMock.mockReset()
  })

  it('treats NO_PREDICTION as intentional suppression with success=true and suggestion=null', async () => {
    runGenerationRequestMock.mockResolvedValue({
      success: true,
      rawOutput: 'NO_PREDICTION.',
      agentLabel: 'Codex'
    })

    const result = await generatePromptSuggestion({
      context: {
        lastUserPrompt: 'Looks good, we are done.',
        lastAssistantMessage: 'All checks passed.'
      },
      params: PARAMS,
      target: TARGET
    })

    expect(result).toEqual({
      success: true,
      suggestion: null,
      agentLabel: 'Codex'
    })
  })

  it('sanitizes and returns non-empty generated prompt suggestions', async () => {
    runGenerationRequestMock.mockResolvedValue({
      success: true,
      rawOutput: 'Suggestion: "Run the end-to-end smoke suite"',
      agentLabel: 'Codex'
    })

    const result = await generatePromptSuggestion({
      context: {
        lastUserPrompt: 'Fix login redirect',
        lastAssistantMessage: 'Updated the callback route.'
      },
      params: PARAMS,
      target: TARGET
    })

    expect(result).toEqual({
      success: true,
      suggestion: 'Run the end-to-end smoke suite',
      agentLabel: 'Codex'
    })
  })
})
