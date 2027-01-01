// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { NewTabAgentMenuModel } from '../agent/launch-menu/new-tab-agent-menu-model'
import type { BotCreateHostChoice } from './bot-create-hosts'
import type { BotAgentSetup } from './BotAgentLaunchPicker'

vi.mock('./BotComputerPicker', () => ({ BotComputerPicker: () => null }))
vi.mock('./BotAgentLaunchPicker', () => ({
  BotAgentLaunchPicker: () => <div data-testid="agent-picker" />
}))
vi.mock('./BotWslSetupCard', () => ({ BotWslSetupCard: () => null }))
vi.mock('./BotWslNoAgentHint', () => ({ BotWslNoAgentHint: () => null }))
vi.mock('./bot-create-server-accounts', () => ({ useServerUpdatable: () => () => false }))
vi.mock('@/components/wsl-host-mark/WslHostMark', () => ({ useWslHostDistro: () => null }))

import { BotRunsOnPicker } from './BotRunsOnPicker'

afterEach(cleanup)

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the picker reads only these fields.
const hostChoice = {
  host: { hostId: 'runtime:env-1', environmentId: 'env-1' },
  otherAccount: null,
  defaultUnavailable: null,
  wslSetup: { state: { phase: 'idle' }, finish: vi.fn(), cancel: vi.fn(), retry: vi.fn() }
} as unknown as BotCreateHostChoice
// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the picker reads only the agent.
const setup = { agent: 'claude' } as unknown as BotAgentSetup

function settled(detectionFailed: boolean, refresh = vi.fn(async () => [])): NewTabAgentMenuModel {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the picker reads only the detection.
  return {
    state: 'settled',
    rows: [],
    detection: { detectionFailed, isRefreshing: false, refresh }
  } as unknown as NewTabAgentMenuModel
}

function picker(model: NewTabAgentMenuModel, showSubmitFeedback = false): void {
  render(
    <TooltipProvider>
      <BotRunsOnPicker
        hostChoice={hostChoice}
        setup={setup}
        model={model}
        choices={[]}
        onSetupChange={vi.fn()}
        showSubmitFeedback={showSubmitFeedback}
      />
    </TooltipProvider>
  )
}

it('says a computer has no agents only once its probe answered none', () => {
  picker(settled(false), true)
  expect(screen.getByText('No agents')).toBeTruthy()
  expect(screen.getByRole('alert').textContent).toBe('No agents available')
})

it('says a probe that couldn’t answer couldn’t detect the agents, and Try again probes again', () => {
  const refresh = vi.fn(async () => [])
  picker(settled(true, refresh), true)
  expect(screen.queryByText('No agents')).toBeNull()
  expect(screen.queryByText('No agents available')).toBeNull()
  expect(
    screen.getByText('Couldn’t detect installed agents. Check the host connection and try again.')
  ).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  expect(refresh).toHaveBeenCalledTimes(1)
})
