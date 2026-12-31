// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { AgentLaunchSetupPanel } from './AgentLaunchSetupPanel'
import {
  observeAgentPickerAcquisition,
  retryAgentPickerCatalog
} from './agent-launch-picker-acquisition'
import { clearWarmAgentPickerCatalogCacheForTests } from './agent-picker-warm-catalog-cache'
import type { AgentSessionModelOption } from '../../../../shared/agent-session/options/model-catalog/agent-session-model-option'
import type { TuiAgent } from '../../../../shared/agent-launch/catalog/tui-agent'
import type {
  AgentPickerDraft,
  AgentPickerEntry
} from '../../../../shared/agent-launch/picker/agent-launch-picker'

afterEach(() => {
  cleanup()
  clearWarmAgentPickerCatalogCacheForTests()
})

const model = (id: string, label: string, ...efforts: string[]): AgentSessionModelOption => ({
  id,
  label,
  isDefault: false,
  efforts: efforts.map((value) => ({ value, label: value }))
})
const listing = (models: AgentSessionModelOption[]): AgentPickerEntry['catalog'] => ({
  origin: 'probe',
  fetchedAt: 1,
  models
})
const entry = (
  agent: TuiAgent,
  label: string,
  rest: Pick<AgentPickerEntry, 'catalog' | 'catalogRead'>
): AgentPickerEntry => ({
  agent,
  label,
  rows: [{ kind: 'cli', agent, chat: true }],
  surfaces: ['chat', 'terminal'],
  defaultSurface: 'chat',
  terminal: {},
  structured: {},
  ownerKey: 'model-list',
  ...rest
})

const LEVELS = ['low', 'medium', 'high']
const ANTIGRAVITY = [
  model('gemini-4-neon', 'Gemini Neon', ...LEVELS, 'xhigh'),
  model('gemini-4-carbon', 'Gemini Carbon', ...LEVELS),
  model('gemini-helium', 'Gemini Helium', ...LEVELS, 'xhigh'),
  model('gemini-4-hydrogen', 'Gemini Hydrogen', ...LEVELS, 'xhigh'),
  model('gemini-pro-orchestrator-neon', 'Orchestrator (Neon)'),
  model('gemini-pro-orchestrator-carbon', 'Orchestrator (Carbon)')
]

function panel(shown: AgentPickerEntry, picked?: string) {
  const draft: AgentPickerDraft = {
    agent: shown.agent,
    surface: 'chat',
    choices: picked ? { model: picked } : {}
  }
  return (
    <TooltipProvider>
      <AgentLaunchSetupPanel
        entry={shown}
        draft={draft}
        getDraft={() => draft}
        onDraftChange={() => {}}
        onUse={() => {}}
      />
    </TooltipProvider>
  )
}
const rows = () =>
  [...document.querySelectorAll('[cmdk-item]')].map((row) => row.getAttribute('data-value'))

it('lists every Claude model at once, newest first, with no fold', () => {
  const ids = [
    'claude-opus-5-6',
    'claude-fable-5-2',
    'claude-sonnet-5-6',
    'claude-haiku-4-5',
    'claude-opus-4-8',
    'claude-sonnet-5',
    'claude-opus-5-5'
  ]
  render(
    panel(
      entry('claude', 'Claude', {
        catalog: listing(ids.map((id) => model(id, id))),
        catalogRead: 'settled'
      })
    )
  )
  expect(rows()).toEqual([
    'claude-opus-5-6',
    'claude-fable-5-2',
    'claude-sonnet-5-6',
    'claude-opus-5-5',
    'claude-sonnet-5',
    'claude-opus-4-8',
    'claude-haiku-4-5'
  ])
  expect(screen.queryByText(/More models/)).toBe(null)
})

it('lists every Antigravity model and offers Extra high only where the model has it', () => {
  const shown = entry('antigravity', 'Antigravity', {
    catalog: listing(ANTIGRAVITY),
    catalogRead: 'settled'
  })
  const { rerender } = render(panel(shown, 'gemini-4-neon'))
  expect(rows()).toEqual(ANTIGRAVITY.map(({ id }) => id))
  expect(screen.queryByRole('status')).toBe(null)
  const strongest = () => {
    const slider = screen.getByRole('slider', { name: 'Effort' })
    return [slider.getAttribute('aria-valuemax'), slider.parentElement?.lastChild?.textContent]
  }
  const withExtraHigh = strongest()
  expect(withExtraHigh[1]).toMatch(/XHigh$/)
  rerender(panel(shown, 'gemini-4-carbon'))
  expect(strongest()[1]).toMatch(/High$/)
  expect(strongest()[1]).not.toMatch(/XHigh$/)
  expect(Number(withExtraHigh[0]) - Number(strongest()[0])).toBe(1)
})

it('says the built-in Antigravity list is short while the host list loads and after it fails', () => {
  const unknown = { origin: 'unknown' } as const
  const { rerender } = render(
    panel(entry('antigravity', 'Antigravity', { catalog: unknown, catalogRead: 'pending' }))
  )
  expect(rows()).toEqual(['gemini-helium', 'gemini-4-hydrogen'])
  expect(screen.getByRole('status').textContent).toBe('Loading models…')
  rerender(panel(entry('antigravity', 'Antigravity', { catalog: unknown, catalogRead: 'failed' })))
  expect(rows()).toEqual(['gemini-helium', 'gemini-4-hydrogen'])
  expect(screen.getByRole('status').textContent).toContain('Could not load Antigravity models.')
  expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy()
})

it('Retry relists past a held failure, and a later Refresh keeps every model', async () => {
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0))
  let shown = [entry('antigravity', 'Antigravity', { catalog: { origin: 'unknown' } })]
  // As the host answers: a failure is held until a caller asks for a new listing.
  let held: AgentPickerEntry['catalog'] = { origin: 'unknown' }
  const read = vi.fn(async (_entry, _wait, _signal, relist = false) => {
    if (relist) {
      held = listing(ANTIGRAVITY)
    }
    return held
  })
  const stop = observeAgentPickerAcquisition(
    'model-list',
    shown,
    { catalog: read, support: async () => undefined },
    { publish: (next) => (shown = next), selected: () => 'antigravity' }
  )
  try {
    await settle()
    const { rerender } = render(panel(shown[0]))
    expect(rows()).toEqual(['gemini-helium', 'gemini-4-hydrogen'])
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    await settle()
    rerender(panel(shown[0]))
    expect(rows()).toEqual(ANTIGRAVITY.map(({ id }) => id))
    retryAgentPickerCatalog('model-list', 'antigravity', true)
    await settle()
    rerender(panel(shown[0]))
    expect(rows()).toEqual(ANTIGRAVITY.map(({ id }) => id))
  } finally {
    stop()
  }
})
