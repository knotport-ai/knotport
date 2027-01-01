// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ConfirmationDialogProvider } from '@/components/dismiss/confirmation/confirmation-dialog'
import {
  ATTENTION_SETTINGS_DEFAULTS,
  type AttentionSettings
} from '../../../../../shared/attention/attention-settings'
import type { AttentionView } from '../../../../../shared/attention/attention-view'
import type { RhythmProfile } from '../../../../../shared/attention/rhythm-profile'
import { replayAttention } from '../../../../../shared/attention/attention-replay'
import { buildInterfaceSettingsSections } from '../navigation/settings-navigation-interface-sections'
import { MyRhythmPane } from './MyRhythmPane'

const NOW = Date.UTC(2026, 1, 18, 9)
const PROFILE: RhythmProfile = {
  computedAt: NOW,
  timeZone: 'Asia/Riyadh',
  activeDays: 42,
  sleep: {
    weekday: { window: { from: -15, to: 465, nights: 28, spread: 20 }, confidence: 'high' },
    weekend: { window: { from: 60, to: 600, nights: 3, spread: 70 }, confidence: 'low' }
  },
  focus: { from: 10, to: 12, seen: 40 },
  batch: null,
  responsive: null,
  zoneShifted: false
}
const preview: AttentionView['preview'] = {
  ...replayAttention({
    alerts: [],
    since: 0,
    until: 14 * 24 * 60 * 60_000,
    timeZone: 'UTC',
    settings: ATTENTION_SETTINGS_DEFAULTS,
    profileAt: () => null
  }),
  alerts: 20,
  asleep: 6,
  held: 5
}

let view: AttentionView
let changed: () => void
const api = {
  view: vi.fn(async () => view),
  deliverNow: vi.fn(async () => undefined),
  forget: vi.fn(async () => undefined),
  onChanged: (listener: () => void) => {
    changed = listener
    return () => undefined
  }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
  view = { profile: PROFILE, learnedSince: null, preview, waiting: [] }
  vi.stubGlobal('api', { attention: api })
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

function show(attention: Partial<AttentionSettings> = {}) {
  const saved: (AttentionSettings | undefined)[] = []
  function Host(): React.JSX.Element {
    const [settings, setSettings] = useState({
      attention: { ...ATTENTION_SETTINGS_DEFAULTS, ...attention }
    })
    return (
      <ConfirmationDialogProvider>
        <MyRhythmPane
          settings={settings}
          updateSettings={(updates) => {
            saved.push(updates.attention)
            if (updates.attention) {
              setSettings({ attention: updates.attention })
            }
          }}
        />
      </ConfirmationDialogProvider>
    )
  }
  render(<Host />)
  return saved
}
const checked = (control: HTMLElement): string | null => control.getAttribute('aria-checked')
const toggle = (name: string): HTMLElement => screen.getByRole('switch', { name })

// First: what was read once is shown again at once, and this is about never having read it.
it('says so when what was learned can’t be read, and tries again', async () => {
  api.view.mockRejectedValueOnce(new Error('busy'))
  show()
  await screen.findByText('Could not read what was learned')
  fireEvent.click(screen.getByRole('button', { name: /try again/i }))
  await screen.findByText('11:45 PM to 7:45 AM')
})

it('starts with nothing held, nothing let through and no presence kept', async () => {
  show()
  await screen.findByText('11:45 PM to 7:45 AM')
  expect(checked(toggle('Hold alerts while I sleep'))).toBe('false')
  expect(checked(toggle('Record when this computer is in use'))).toBe('false')
  expect(checked(toggle('Learn my rhythm'))).toBe('true')
  const kinds = within(screen.getByRole('group', { name: 'Always let through' }))
  const boxes = kinds.getAllByRole('checkbox')
  expect(boxes).toHaveLength(6)
  boxes.forEach((box) => expect(checked(box)).toBe('false'))
})

it('shows each night with how many it was read from, and what holding would have changed', async () => {
  show()
  await screen.findByText('11:45 PM to 7:45 AM')
  screen.getByText('From 28 nights, usually within 20 minutes of each other.')
  screen.getByText(/From 3 nights so far\. No alert waits for it/)
  screen.getByText('From 42 days with activity on this computer.')
  screen.getByText('What this would have changed')
  screen.getByText(/6 of 20 alerts in the last 14 days came during your nights\. 5 could wait/)
  screen.getByText('10:00 AM to 12:00 PM')
})

it('says what it still needs in the first week, and shows no night yet', async () => {
  view = { ...view, profile: { ...PROFILE, activeDays: 4 } }
  show()
  await screen.findByText(/It needs 7 days with activity here and has 4 so far/)
  screen.getByText(/Nothing yet\. Too little is known of your nights/)
  await waitFor(() => expect(screen.queryByText('Nights before a weekday')).toBeNull())
  expect(screen.queryByText('Deep in work')).toBeNull()
})

it('saves each choice beside the others', async () => {
  const saved = show({ letThrough: ['approvals'] })
  fireEvent.click(toggle('Hold alerts while I sleep'))
  fireEvent.click(screen.getByRole('checkbox', { name: 'Messages from people' }))
  fireEvent.click(toggle('Record when this computer is in use'))
  expect(saved).toEqual([
    { ...ATTENTION_SETTINGS_DEFAULTS, holding: true, letThrough: ['approvals'] },
    { ...ATTENTION_SETTINGS_DEFAULTS, holding: true, letThrough: ['approvals', 'people'] },
    {
      ...ATTENTION_SETTINGS_DEFAULTS,
      holding: true,
      letThrough: ['approvals', 'people'],
      presenceHistory: true
    }
  ])
})

it('asks for two hours of quiet with one press, and ends it with another', async () => {
  const saved = show()
  fireEvent.click(screen.getByRole('button', { name: 'For 2 hours' }))
  expect(saved.at(-1)?.doNotDisturbUntil).toBe(NOW + 2 * 60 * 60_000)
  fireEvent.click(screen.getByRole('button', { name: 'Turn off' }))
  expect(saved.at(-1)?.doNotDisturbUntil).toBeNull()
})

it('gives out what waits at a press, and shows it as soon as something waits', async () => {
  show({ holding: true })
  await screen.findByText('What this changes')
  expect(screen.queryByRole('button', { name: 'Deliver now' })).toBeNull()
  const alert = { category: 'questions', title: 'Which one?', heldAt: NOW, opens: false } as const
  view = {
    ...view,
    waiting: [
      { ...alert, id: 'a', releaseAt: NOW + 1 },
      { ...alert, id: 'b', releaseAt: NOW + 2 }
    ]
  }
  act(() => changed())
  await screen.findByText('2 alerts are waiting')
  fireEvent.click(screen.getByRole('button', { name: 'Deliver now' }))
  expect(api.deliverNow).toHaveBeenCalledOnce()
})

it('deletes everything learned only once the owner agrees', async () => {
  show()
  fireEvent.click(screen.getByRole('button', { name: 'Forget' }))
  let dialog = await screen.findByRole('dialog')
  fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
  await act(async () => undefined)
  expect(api.forget).not.toHaveBeenCalled()

  fireEvent.click(screen.getByRole('button', { name: 'Forget' }))
  dialog = await screen.findByRole('dialog')
  fireEvent.click(within(dialog).getByRole('button', { name: 'Forget' }))
  await waitFor(() => expect(api.forget).toHaveBeenCalledOnce())
})

it('is a page of the app on this computer, not of a browser tab', () => {
  const pages = (isWebClient: boolean): string[] => {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: every other option may be left out here.
    const options = { isWebClient } as Parameters<typeof buildInterfaceSettingsSections>[0]
    return buildInterfaceSettingsSections(options).map(({ id }) => id)
  }
  expect(pages(false)).toContain('rhythm')
  expect(pages(true)).not.toContain('rhythm')
})
