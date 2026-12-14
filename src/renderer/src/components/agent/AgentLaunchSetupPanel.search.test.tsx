// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { Command, CommandInput } from '@/components/ui/command'
import { TooltipProvider } from '@/components/ui/tooltip'
import { AgentLaunchSetupPanel } from './AgentLaunchSetupPanel'
import { AgentLaunchSetupSearchInput } from './AgentLaunchSetupSearchInput'
import type {
  AgentPickerDraft,
  AgentPickerEntry
} from '../../../../shared/agent-launch/picker/agent-launch-picker'

afterEach(cleanup)

const model = (id: string) => ({ id, label: id, isDefault: false, efforts: [] })
const ENTRY: AgentPickerEntry = {
  agent: 'antigravity',
  label: 'Antigravity',
  rows: [{ kind: 'cli', agent: 'antigravity', chat: true }],
  surfaces: ['chat', 'terminal'],
  defaultSurface: 'chat',
  terminal: {},
  structured: {},
  catalog: { origin: 'probe', fetchedAt: 1, models: [model('gemini-4-neon'), model('gpt-oss')] },
  catalogRead: 'settled',
  ownerKey: 'search-keys'
}
const DRAFT: AgentPickerDraft = {
  agent: 'antigravity',
  surface: 'chat',
  choices: { model: 'gemini-4-neon' }
}

function Controlled({ onClear }: { onClear: () => void }) {
  const [value, setValue] = useState('abc')
  return (
    <Command>
      <CommandInput
        variant="pill"
        value={value}
        onValueChange={(next) => {
          if (next === '') {
            onClear()
          }
          setValue(next)
        }}
      />
    </Command>
  )
}

it('pill clear button empties the query and keeps the input focused', () => {
  const onClear = vi.fn()
  render(<Controlled onClear={onClear} />)
  const input = document.querySelector<HTMLInputElement>('[cmdk-input]')!
  input.focus()
  const clear = screen.getByRole('button', { name: 'Clear search' })
  expect(fireEvent.mouseDown(clear)).toBe(false)
  fireEvent.click(clear)
  expect(onClear).toHaveBeenCalledTimes(1)
  expect(input.value).toBe('')
  expect(document.activeElement).toBe(input)
  expect(screen.queryByRole('button', { name: 'Clear search' })).toBeNull()
})

function searchInput(value: string) {
  return (
    <TooltipProvider>
      <Command>
        <AgentLaunchSetupSearchInput
          entry={ENTRY}
          autoFocus={false}
          disabled={false}
          catalogPending={false}
          value={value}
          onValueChange={() => {}}
          searchAllAgents={false}
          searching={false}
        />
      </Command>
    </TooltipProvider>
  )
}

it('refresh shows only for an empty query', () => {
  const { rerender } = render(searchInput(''))
  expect(screen.queryByRole('button', { name: 'Refresh models' })).not.toBeNull()
  rerender(searchInput('gem'))
  expect(screen.queryByRole('button', { name: 'Refresh models' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Clear search' })).not.toBeNull()
})

it('composer menu panel uses the inset pill search', () => {
  render(
    <TooltipProvider>
      <AgentLaunchSetupPanel
        entry={ENTRY}
        draft={DRAFT}
        getDraft={() => DRAFT}
        onDraftChange={() => {}}
        onUse={() => {}}
        composerMenu
      />
    </TooltipProvider>
  )
  const wrapper = document.querySelector('[data-cmdk-input-wrapper]')!
  expect(wrapper.className).toContain('rounded-[8px]')
  expect(wrapper.parentElement?.className).toContain('px-2')
})

it('orders kept setup controls from effort to permissions, optional chips and Apply', () => {
  const draft: AgentPickerDraft = {
    agent: 'claude',
    surface: 'chat',
    choices: { model: 'fixture' }
  }
  const panel = (chips: boolean) => (
    <TooltipProvider>
      <AgentLaunchSetupPanel
        mode="select"
        entry={{
          ...ENTRY,
          agent: 'claude',
          label: 'Claude',
          rows: [{ kind: 'cli', agent: 'claude', chat: true }],
          keptSetup: { permissions: ['ask', 'full-access'], inheritLabel: 'Same as chats' },
          structured: { permissionMode: 'full-access' },
          catalog: {
            origin: 'probe',
            fetchedAt: 1,
            verified: true,
            models: [
              {
                ...model('fixture'),
                isDefault: true,
                efforts: [
                  { value: 'low', label: 'Low' },
                  { value: 'high', label: 'High' }
                ],
                chatEfforts: chips ? [{ value: 'ultracode', label: 'Ultracode' }] : [],
                supportsFastMode: chips
              }
            ]
          }
        }}
        draft={draft}
        getDraft={() => draft}
        onDraftChange={() => {}}
        onUse={() => {}}
        applyFooter={{ canApply: true, onApply: vi.fn() }}
      />
    </TooltipProvider>
  )
  const { rerender } = render(panel(true))
  const button = (name: string) => screen.getByRole('button', { name })
  const permissions = button('Claude permissions')
  expect(permissions.textContent).toContain('Same as chats')
  expect(permissions.textContent).toContain('Full access')
  const controls = [
    screen.getByRole('radio', { name: 'High' }),
    permissions,
    button('Ultracode'),
    button('Fast'),
    button('Apply')
  ]
  for (const [index, element] of controls.slice(1).entries()) {
    expect(
      controls[index].compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
  }
  rerender(panel(false))
  expect(screen.queryByRole('button', { name: /Ultracode|Fast/ })).toBeNull()
  expect(button('Apply').hasAttribute('disabled')).toBe(false)
})
