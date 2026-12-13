// @vitest-environment happy-dom

import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { getDefaultSettings } from '../../../../shared/knotport-profiles/constants'
import { prepareSkippedOnboardingPreferences } from './onboarding-flow-state'
import { STEPS, stepIndexAfterCompletedStep } from './use-onboarding-flow-types'
import { savedYoloPermissions } from './use-onboarding-yolo-permissions'
import { ThemeStep } from './ThemeStep'

afterEach(() => {
  cleanup()
})

describe('Onboarding simplification invariants', () => {
  it('removes agent_surface from STEPS and starts on agent', () => {
    expect(STEPS.map((step) => step.id)).toEqual([
      'agent',
      'theme',
      'integrations',
      'windows_terminal',
      'notifications'
    ])
    expect(STEPS[stepIndexAfterCompletedStep(-1)].id).toBe('agent')
  })

  it('defaults YOLO mode to enabled', () => {
    const defaults = getDefaultSettings('/test')
    expect(defaults.agentDefaultSurface).toBe('chat')
    expect(defaults.agentPermissionDefault).toBe('full-access')
    expect(defaults.nativeChatPermissionMode).toBe('full-access')
    expect(savedYoloPermissions(undefined)).toBe(true)
    expect(savedYoloPermissions(defaults)).toBe(true)
  })

  it('persists chat surface when skipping from agent and restores color mode when skipping from theme', async () => {
    const updateSettings = vi.fn()
    const setTheme = vi.fn()
    const applyTheme = vi.fn()
    const setError = vi.fn()

    await prepareSkippedOnboardingPreferences({
      currentStepId: 'agent',
      themeBeforePreview: null,
      settingsTheme: 'dark',
      selectedAgent: 'claude',
      agentSurface: 'chat',
      settings: { agentDefaultSurface: 'terminal' },
      setTheme,
      applyTheme,
      updateSettings,
      setError
    })
    expect(updateSettings).toHaveBeenCalledWith({
      agentDefaultSurface: 'chat',
      defaultTuiAgent: 'claude'
    })

    updateSettings.mockClear()
    await prepareSkippedOnboardingPreferences({
      currentStepId: 'theme',
      themeBeforePreview: 'light',
      settingsTheme: 'dark',
      selectedAgent: null,
      agentSurface: 'chat',
      settings: { agentDefaultSurface: 'chat' },
      setTheme,
      applyTheme,
      updateSettings,
      setError
    })
    expect(setTheme).toHaveBeenCalledWith('light')
    expect(applyTheme).toHaveBeenCalledWith('light')
    expect(updateSettings).toHaveBeenCalledWith({ theme: 'light' })
  })

  it('renders only System, Dark, and Light color modes in ThemeStep without custom themes or plugins', () => {
    const settings = getDefaultSettings('/test')
    render(
      <ThemeStep
        theme="system"
        onThemeChange={() => {}}
        settings={settings}
        updateSettings={async () => {}}
      />
    )
    expect(screen.getByRole('radio', { name: /^System\b/ })).toBeTruthy()
    expect(screen.getByRole('radio', { name: /^Dark\b/ })).toBeTruthy()
    expect(screen.getByRole('radio', { name: /^Light\b/ })).toBeTruthy()
    expect(screen.queryByText(/Browse theme plugins/i)).toBeNull()
    expect(screen.queryByText(/More themes/i)).toBeNull()
  })
})
