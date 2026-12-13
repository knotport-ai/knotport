import { useState } from 'react'
import { defineFixture } from '../../component-fixtures/component-fixture'
import { getDefaultSettings } from '../../../../shared/knotport-profiles/constants'
import { getDefaultOnboardingState } from '../../../../shared/onboarding/onboarding-defaults'
import type { TuiAgent } from '../../../../shared/agent-launch/catalog/tui-agent'
import { useAppStore } from '@/store'
import OnboardingFlow from './OnboardingFlow'

const detectedAgentIds: TuiAgent[] = ['claude', 'codex']

function stubOnboardingApis(): void {
  const dark = document.documentElement.classList.contains('dark')
  const currentSettings = useAppStore.getState().settings
  if (currentSettings) {
    useAppStore.setState({
      settings: { ...currentSettings, theme: dark ? 'dark' : 'light' }
    })
  }
  const settingsApi = window.api?.settings
  if (settingsApi) {
    settingsApi.previewGhosttyImport = async () => ({
      found: false,
      diff: {},
      unsupportedKeys: []
    })
  }
}

function OnboardingFlowHarness({ initialStep }: { initialStep: number }) {
  const [onboarding, setOnboarding] = useState(() => ({
    ...getDefaultOnboardingState(),
    lastCompletedStep: initialStep
  }))
  return (
    <div className="relative h-[860px] w-[1240px]">
      <OnboardingFlow onboarding={onboarding} onOnboardingChange={setOnboarding} />
    </div>
  )
}

const store = {
  settings: getDefaultSettings('/Users/preview'),
  detectedAgentIds,
  isDetectingAgents: false,
  isRefreshingAgents: false,
  preflightStatus: {
    git: { installed: true },
    gh: { installed: true, authenticated: true }
  },
  preflightStatusChecked: true
}

export const defaultAgentStep = defineFixture({
  width: 1240,
  store,
  setup: stubOnboardingApis,
  render: () => <OnboardingFlowHarness initialStep={-1} />
})

export const colorModeStep = defineFixture({
  width: 1240,
  store,
  setup: stubOnboardingApis,
  render: () => <OnboardingFlowHarness initialStep={1} />
})

export const notificationsStep = defineFixture({
  width: 1240,
  store,
  setup: stubOnboardingApis,
  render: () => <OnboardingFlowHarness initialStep={4} />
})
