// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { getDefaultSettings } from '../../../../../shared/orca-profiles/constants'
import { LOCAL_SETTINGS_HOST_SCOPE } from '../host-scope/settings-host-scope'
import { ActiveSettingsSectionProvider } from '../section-layout/SettingsSection'

const { mockState } = vi.hoisted(() => ({
  mockState: {
    settingsSearchQuery: '',
    runtimeEnvironments: []
  }
}))

vi.mock('@/store/index', async () => ({
  useAppStore: (await import('zustand')).create(() => mockState)
}))
vi.mock('@/runtime/native-chat/host-capabilities/structured-agent-session-host-capability', () => ({
  useChatSettingsOwnPermissions: () => true,
  useStructuredAgentSessionHostCapabilityState: () => 'supported',
  useStructuredAgentSessionHostQueuesMessages: () => true
}))
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({
  callRuntimeRpc: vi.fn()
}))
vi.mock('../source-control/text-actions/SourceControlTextActionAgentPicker', () => ({
  SourceControlTextActionAgentPicker: () => <div data-testid="text-action-agent-picker" />
}))
vi.mock('../appearance/chat/AppearanceChatSection', () => ({
  AppearanceChatSection: () => <div />
}))
vi.mock('./ChatTurnActivitySetting', () => ({
  ChatTurnActivitySetting: () => <div />
}))
vi.mock('./NativeChatInlineVisualsSetting', () => ({
  NativeChatInlineVisualsSetting: () => <div />
}))
vi.mock('../agents/surfaces/AgentDefaultSurfaceSection', () => ({
  AgentDefaultSurfaceSection: () => <div />
}))
vi.mock('./ChatAgentLaunchSettings', () => ({
  ChatAgentLaunchSettings: () => <div />
}))
vi.mock('./ChatPermissionSetting', () => ({
  ChatPermissionSetting: () => <div />
}))
vi.mock('./NativeChatIdleStopSetting', () => ({
  NativeChatIdleStopSetting: () => <div />
}))
vi.mock('./NativeChatHostSwitchSetting', () => ({
  NativeChatHostSwitchSetting: () => <div />
}))
vi.mock('./NativeChatShellEnvironmentSetting', () => ({
  NativeChatShellEnvironmentSetting: () => <div />
}))

import { ChatPromptSuggestionsSetting } from './ChatPromptSuggestionsSetting'
import { ChatSettingsSection } from './ChatSettingsSection'

afterEach(() => {
  cleanup()
})

const baseSettings = () => getDefaultSettings('/tmp/fixture-home')

describe('ChatPromptSuggestionsSetting', () => {
  it('defaults Antigravity/non-native fallback to off and toggles it cleanly', () => {
    const updateSettings = vi.fn()
    render(
      <ChatPromptSuggestionsSetting
        settings={baseSettings()}
        updateSettings={updateSettings}
        writeSourceControlAiSettings={async () => {}}
        title="Suggested prompts"
        description="Press Tab to accept."
        promptSuggestionsEnabled
      />
    )

    const fallbackSwitch = screen.getByRole('switch', {
      name: /Suggest follow-ups for Antigravity/i
    })
    expect(fallbackSwitch.getAttribute('aria-checked')).toBe('false')
    expect(document.getElementById('chat-prompt-suggestions-agent')).toBeNull()

    fireEvent.click(fallbackSwitch)
    expect(updateSettings).toHaveBeenCalledWith({ nativeChatPromptSuggestionsFallback: true })
  })

  it('tracks dirty state across prompt-suggestion recipe edits and discard', () => {
    const onDirtyChange = vi.fn()
    render(
      <ChatPromptSuggestionsSetting
        settings={{ ...baseSettings(), nativeChatPromptSuggestionsFallback: true }}
        updateSettings={vi.fn()}
        writeSourceControlAiSettings={async () => {}}
        title="Suggested prompts"
        description="Press Tab to accept."
        promptSuggestionsEnabled
        forceVisible
        onDirtyChange={onDirtyChange}
      />
    )

    const recipeCard = document.getElementById('chat-prompt-suggestions-agent')!
    const template = within(recipeCard).getByLabelText('Command template')
    fireEvent.change(template, { target: { value: 'Next: {lastUserPrompt}' } })
    expect(onDirtyChange).toHaveBeenLastCalledWith(true)

    fireEvent.click(within(recipeCard).getByRole('button', { name: 'Discard' }))
    expect(onDirtyChange).toHaveBeenLastCalledWith(false)
  })
})

describe('ChatSettingsSection dual-dirty discard', () => {
  it('clears dirty state cleanly when both prompt-suggestion and chat-naming recipes are discarded together', () => {
    const onChatPromptDirtyChange = vi.fn()
    const settings = {
      ...baseSettings(),
      nativeChatPromptSuggestions: true,
      nativeChatPromptSuggestionsFallback: true,
      nativeChatAutoName: true
    }

    const { rerender } = render(
      <ActiveSettingsSectionProvider value="chat">
        <ChatSettingsSection
          settings={settings}
          updateSettings={vi.fn()}
          writeSourceControlAiSettings={async () => {}}
          onChatPromptDirtyChange={onChatPromptDirtyChange}
          chatPromptDiscardSignal={0}
          hasUnsavedChatPromptChanges={false}
          searchEntries={[]}
          showDesktopOnlySettings
          hostScope={LOCAL_SETTINGS_HOST_SCOPE}
          isMounted
        />
      </ActiveSettingsSectionProvider>
    )

    const promptCard = document.getElementById('chat-prompt-suggestions-agent')!
    const namingCard = document.getElementById('chat-names-agent')!

    fireEvent.change(within(promptCard).getByLabelText('Command template'), {
      target: { value: 'Follow up: {lastUserPrompt}' }
    })
    fireEvent.change(within(namingCard).getByLabelText('Command template'), {
      target: { value: 'Title: {firstPrompt}' }
    })
    expect(onChatPromptDirtyChange).toHaveBeenLastCalledWith(true)

    rerender(
      <ActiveSettingsSectionProvider value="chat">
        <ChatSettingsSection
          settings={settings}
          updateSettings={vi.fn()}
          writeSourceControlAiSettings={async () => {}}
          onChatPromptDirtyChange={onChatPromptDirtyChange}
          chatPromptDiscardSignal={1}
          hasUnsavedChatPromptChanges
          searchEntries={[]}
          showDesktopOnlySettings
          hostScope={LOCAL_SETTINGS_HOST_SCOPE}
          isMounted
        />
      </ActiveSettingsSectionProvider>
    )

    expect(onChatPromptDirtyChange).toHaveBeenLastCalledWith(false)
  })
})
