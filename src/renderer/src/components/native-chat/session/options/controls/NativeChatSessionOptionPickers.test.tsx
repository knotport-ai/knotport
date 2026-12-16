// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { AgentPickerEntry } from '../../../../../../../shared/agent-launch/picker/agent-launch-picker'
import type {
  SessionOptionDescriptor,
  SessionOptionsSurface,
  SessionOptionValue
} from '../../../../../../../shared/native-chat/input/native-chat-session-options'
import type { NativeChatHarnessSwitchControl } from '../structured/use-native-chat-harness-switch'
import { NativeChatSessionOptionPickers } from './NativeChatSessionOptionPickers'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const ENTRIES: AgentPickerEntry[] = [
  {
    agent: 'claude',
    label: 'Claude',
    rows: [],
    surfaces: ['chat'],
    defaultSurface: 'chat',
    terminal: {},
    structured: { model: 'claude-sonnet-4-6' },
    catalog: {
      origin: 'probe',
      fetchedAt: 1,
      models: [
        {
          id: 'claude-sonnet-4-6',
          label: 'Sonnet 4.6',
          isDefault: true,
          efforts: [
            { value: 'low', label: 'Low' },
            { value: 'medium', label: 'Medium' },
            { value: 'high', label: 'High' }
          ]
        },
        {
          id: 'claude-opus-4-6',
          label: 'Opus 4.6',
          isDefault: false,
          efforts: [
            { value: 'low', label: 'Low' },
            { value: 'medium', label: 'Medium' },
            { value: 'high', label: 'High' },
            { value: 'max', label: 'Max' }
          ]
        }
      ]
    },
    catalogRead: 'settled'
  },
  {
    agent: 'antigravity',
    label: 'Antigravity',
    rows: [],
    surfaces: ['chat'],
    defaultSurface: 'chat',
    terminal: {},
    structured: { model: 'orchestrator-carbon' },
    catalog: {
      origin: 'probe',
      fetchedAt: 1,
      models: [
        {
          id: 'orchestrator-carbon',
          label: 'Orchestrator (Carbon)',
          isDefault: true,
          defaultEffort: 'low',
          efforts: [{ value: 'low', label: 'Low' }]
        },
        {
          id: 'gemini-4-carbon',
          label: 'Gemini 4 Carbon',
          isDefault: false,
          defaultEffort: 'medium',
          efforts: [
            { value: 'low', label: 'Low' },
            { value: 'medium', label: 'Medium' },
            { value: 'high', label: 'High' }
          ]
        }
      ]
    },
    catalogRead: 'settled'
  }
]

const LIVE_SNAPSHOT: SessionOptionDescriptor[] = [
  {
    id: 'model',
    category: 'model',
    label: 'Model',
    transport: 'agent-session',
    settable: true,
    valueSource: 'reported',
    kind: {
      type: 'select',
      currentValue: 'claude-sonnet-4-6',
      choices: [
        { value: 'claude-sonnet-4-6', label: 'Sonnet 4.6' },
        { value: 'claude-opus-4-6', label: 'Opus 4.6' }
      ]
    }
  },
  {
    id: 'effort',
    category: 'thought_level',
    label: 'Effort',
    transport: 'agent-session',
    settable: true,
    valueSource: 'reported',
    kind: {
      type: 'select',
      currentValue: 'medium',
      choices: [
        { value: 'low', label: 'Low' },
        { value: 'medium', label: 'Medium', shortLabel: 'Med' },
        { value: 'high', label: 'High' }
      ]
    }
  }
]

function makeSurface(
  setOption: (id: string, value: SessionOptionValue) => void
): SessionOptionsSurface {
  return {
    getSnapshot: () => LIVE_SNAPSHOT,
    subscribe: () => () => {},
    setOption: async (id, value) => {
      setOption(id, value)
      return { snapshot: LIVE_SNAPSHOT }
    },
    invokeAction: async () => ({ snapshot: LIVE_SNAPSHOT })
  }
}

it('stages model and effort picks until Apply, disables Apply when unchanged, and discards unapplied edits on Escape', async () => {
  const setOption = vi.fn()
  const switchTo = vi.fn(async () => true)
  const harnessSwitch: NativeChatHarnessSwitchControl = {
    activeAgent: 'claude',
    selectedAgent: 'claude',
    pendingSwitch: null,
    switching: false,
    idleOnly: true,
    entries: ENTRIES,
    switchTo
  }

  render(
    <TooltipProvider>
      <NativeChatSessionOptionPickers
        surface={makeSurface(setOption)}
        snapshot={LIVE_SNAPSHOT}
        isWorking={false}
        harnessSwitch={harnessSwitch}
        defaultOpen
      />
    </TooltipProvider>
  )

  const applyButton = () => screen.getByRole('button', { name: 'Apply' })
  expect(applyButton()).toHaveProperty('disabled', true)

  // Stage model and effort on the active provider: neither commits nor closes before Apply.
  fireEvent.click(screen.getByText('Opus 4.6'))
  expect(applyButton()).toHaveProperty('disabled', false)
  expect(setOption).not.toHaveBeenCalled()

  fireEvent.click(screen.getByRole('radio', { name: 'High' }))
  expect(setOption).not.toHaveBeenCalled()
  expect(screen.getByRole('radio', { name: 'High' }).getAttribute('aria-checked')).toBe('true')

  // Escape closes and discards unapplied draft changes.
  fireEvent.keyDown(screen.getByRole('radio', { name: 'High' }), { key: 'Escape' })
  expect(screen.queryByRole('button', { name: 'Apply' })).toBeNull()
  expect(setOption).not.toHaveBeenCalled()

  // Reopening starts back at the committed selection with Apply disabled.
  fireEvent.click(screen.getByRole('button', { name: /Sonnet 4\.6/ }))
  expect(applyButton()).toHaveProperty('disabled', true)
  expect(screen.getByRole('radio', { name: 'Medium' }).getAttribute('aria-checked')).toBe('true')

  // Stage and commit via Apply.
  fireEvent.click(screen.getByText('Opus 4.6'))
  fireEvent.click(screen.getByRole('radio', { name: 'High' }))
  fireEvent.click(applyButton())
  await waitFor(() => {
    expect(setOption.mock.calls).toEqual([
      ['model', 'claude-opus-4-6'],
      ['effort', 'high']
    ])
  })
  expect(screen.queryByRole('button', { name: 'Apply' })).toBeNull()
})

it('hides effort completely for single-effort Orchestrator (Carbon), shows segmented pills for multi-effort models, and commits cross-provider switch on Apply', async () => {
  const setOption = vi.fn()
  const switchTo = vi.fn(async () => true)
  const harnessSwitch: NativeChatHarnessSwitchControl = {
    activeAgent: 'claude',
    selectedAgent: 'claude',
    pendingSwitch: null,
    switching: false,
    idleOnly: true,
    entries: ENTRIES,
    switchTo
  }

  render(
    <TooltipProvider>
      <NativeChatSessionOptionPickers
        surface={makeSurface(setOption)}
        snapshot={LIVE_SNAPSHOT}
        isWorking={false}
        harnessSwitch={harnessSwitch}
        defaultOpen
      />
    </TooltipProvider>
  )

  // Preview Antigravity in the left rail without committing.
  fireEvent.click(screen.getByRole('tab', { name: /Antigravity/ }))
  expect(switchTo).not.toHaveBeenCalled()

  // Orchestrator (Carbon) is selected by default and has only 1 effort level -> effort control is completely absent.
  expect(screen.queryByRole('radiogroup')).toBeNull()
  expect(screen.getByRole('button', { name: 'Apply' })).toHaveProperty('disabled', false)

  // Switching to multi-effort Gemini 4 Carbon reveals the segmented effort pills without committing.
  fireEvent.click(screen.getByText('Gemini 4 Carbon'))
  expect(switchTo).not.toHaveBeenCalled()
  const radios = screen.getAllByRole('radio')
  expect(radios.map((r) => r.textContent)).toEqual(['Default', 'Low', 'Med', 'High'])

  fireEvent.click(screen.getByRole('radio', { name: 'High' }))
  expect(switchTo).not.toHaveBeenCalled()

  fireEvent.click(screen.getByRole('button', { name: 'Apply' }))
  await waitFor(() => {
    expect(switchTo).toHaveBeenCalledWith(
      'antigravity',
      { model: 'gemini-4-carbon', effort: 'high' },
      'Gemini 4 Carbon'
    )
  })
  expect(screen.queryByRole('button', { name: 'Apply' })).toBeNull()
})

it('prewarms model catalog on hover or focus of the closed pill without opening the popover', () => {
  const demandModelCatalog = vi.fn()
  const surface: SessionOptionsSurface = {
    ...makeSurface(() => {}),
    demandModelCatalog
  }
  render(
    <TooltipProvider>
      <NativeChatSessionOptionPickers
        surface={surface}
        snapshot={LIVE_SNAPSHOT}
        isWorking={false}
        harnessSwitch={{
          activeAgent: 'claude',
          selectedAgent: 'claude',
          pendingSwitch: null,
          switching: false,
          idleOnly: true,
          entries: ENTRIES,
          switchTo: async () => true
        }}
      />
    </TooltipProvider>
  )

  const trigger = screen.getByRole('button', { name: /Sonnet 4\.6/ })
  fireEvent.pointerEnter(trigger)
  expect(demandModelCatalog).toHaveBeenCalledTimes(1)
  expect(screen.queryByRole('button', { name: 'Apply' })).toBeNull()

  // Repeated hover/focus while still closed does not spam demandModelCatalog.
  fireEvent.focus(trigger)
  expect(demandModelCatalog).toHaveBeenCalledTimes(1)
})

it('renders all 6 effort stops alongside Fast without truncation inside the widened idle switcher popover', () => {
  const sixStopSnapshot: SessionOptionDescriptor[] = [
    LIVE_SNAPSHOT[0],
    {
      id: 'effort',
      category: 'thought_level',
      label: 'Effort',
      transport: 'agent-session',
      settable: true,
      valueSource: 'reported',
      kind: {
        type: 'select',
        currentValue: 'xhigh',
        choices: [
          { value: 'low', label: 'Low' },
          { value: 'medium', label: 'Medium', shortLabel: 'Med' },
          { value: 'high', label: 'High' },
          { value: 'xhigh', label: 'XHigh' },
          { value: 'max', label: 'Max' },
          { value: 'ultra', label: 'Ultra' }
        ]
      }
    },
    {
      id: 'fastMode',
      label: 'Fast mode',
      transport: 'agent-session',
      settable: true,
      valueSource: 'reported',
      kind: { type: 'boolean', currentValue: false }
    }
  ]

  render(
    <TooltipProvider>
      <NativeChatSessionOptionPickers
        surface={makeSurface(() => {})}
        snapshot={sixStopSnapshot}
        isWorking={false}
        harnessSwitch={{
          activeAgent: 'claude',
          selectedAgent: 'claude',
          pendingSwitch: null,
          switching: false,
          idleOnly: true,
          entries: ENTRIES,
          switchTo: async () => true
        }}
        defaultOpen
      />
    </TooltipProvider>
  )

  const radios = screen.getAllByRole('radio')
  expect(radios.map((radio) => radio.textContent)).toEqual([
    'Low',
    'Med',
    'High',
    'XHigh',
    'Max',
    'Ultra'
  ])
  for (const radio of radios) {
    expect(radio.className).toContain('shrink-0')
    expect(radio.className).toContain('whitespace-nowrap')
    expect(radio.querySelector('.truncate')).toBeNull()
  }
  expect(screen.getByRole('button', { name: /Fast/ })).not.toBeNull()
  const popover = document.querySelector('[data-slot="popover-content"]')
  expect(popover?.className).toContain('34rem')
})

it('keeps the composer active descendant aligned without applying the highlight', async () => {
  const models = [
    { value: 'fixture-focus-a', label: 'Fixture Focus A' },
    { value: 'fixture-focus-b', label: 'Fixture Focus B' },
    { value: 'fixture-focus-c', label: 'Fixture Focus C' }
  ]
  const snapshotFor = (currentValue: string): SessionOptionDescriptor[] =>
    LIVE_SNAPSHOT.map((option) =>
      option.id === 'model' && option.kind.type === 'select'
        ? { ...option, kind: { ...option.kind, currentValue, choices: models } }
        : option
    )
  const setOption = vi.fn(async (_id: string, value: SessionOptionValue) => ({
    snapshot: snapshotFor(String(value))
  }))
  const Picker = (value: string) => {
    const snapshot = snapshotFor(value)
    return (
      <TooltipProvider>
        <NativeChatSessionOptionPickers
          surface={{
            getSnapshot: () => snapshot,
            setOption,
            invokeAction: async () => ({ snapshot }),
            subscribe: () => () => {}
          }}
          snapshot={snapshot}
          isWorking={false}
        />
      </TooltipProvider>
    )
  }
  const { rerender } = render(Picker('fixture-focus-a'))
  const open = (name: string) =>
    fireEvent.click(screen.getByRole('button', { name: new RegExp(name) }))
  const search = () => screen.getByRole('combobox')
  const model = (name: string) => screen.getByRole('option', { name: `Fixture Focus ${name}` })
  const activeOption = (name: string) =>
    waitFor(() => {
      const input = search()
      const active = document.getElementById(input.getAttribute('aria-activedescendant') ?? '')
      const list = document.getElementById(input.getAttribute('aria-controls') ?? '')
      const selected = model(name)
      expect(selected.getAttribute('aria-selected')).toBe('true')
      expect(list?.contains(selected)).toBe(true)
      expect(active).toBe(selected)
    })

  open('Fixture Focus A')
  await activeOption('A')
  search().focus()
  fireEvent.keyDown(search(), { key: 'End', code: 'End', ctrlKey: true })
  await activeOption('C')
  expect(model('A').getAttribute('aria-current')).toBe('true')
  expect(setOption).not.toHaveBeenCalled()

  fireEvent.change(search(), { target: { value: 'Fixture Focus B' } })
  await activeOption('B')
  expect(screen.queryByRole('option', { name: 'Fixture Focus A' })).toBeNull()
  fireEvent.click(model('B'))
  expect(setOption).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Apply' }))
  await waitFor(() => {
    expect(setOption.mock.calls).toEqual([['model', 'fixture-focus-b']])
    expect(screen.queryByRole('combobox')).toBeNull()
  })

  rerender(Picker('fixture-focus-b'))
  open('Fixture Focus B')
  await activeOption('B')
  expect(model('B').getAttribute('aria-current')).toBe('true')
})

it('shows the pending target provider icon and label instead of the active provider while switching', () => {
  render(
    <TooltipProvider>
      <NativeChatSessionOptionPickers
        surface={makeSurface(() => {})}
        snapshot={LIVE_SNAPSHOT}
        isWorking
        harnessSwitch={{
          activeAgent: 'codex',
          // Even if a caller passes the old activeAgent, pendingSwitch.agent owns the pill label & icon.
          selectedAgent: 'codex',
          pendingSwitch: { agent: 'claude', model: 'claude-opus-5-5' },
          switching: false,
          idleOnly: true,
          stagesWhenBusy: true,
          turnActive: true,
          entries: ENTRIES,
          switchTo: async () => true
        }}
      />
    </TooltipProvider>
  )

  const trigger = screen.getByRole('button', { name: /claude-opus-5-5/ })
  expect(trigger.getAttribute('aria-label')).toContain('Claude')
  expect(trigger.getAttribute('aria-label')).not.toContain('Codex')
})
