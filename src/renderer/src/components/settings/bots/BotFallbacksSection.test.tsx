// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { NewTabAgentMenuModel } from '@/components/agent/launch-menu/new-tab-agent-menu-model'
import type { Bot, BotAgent } from '../../../../../shared/bot-types'
import { makeTestBot } from '../../../../../shared/bots/bot.test-fixture'
import { BotFallbacksSection } from './BotFallbacksSection'

// The host's real agent menu needs a running host; a select stands in for the picker's choice.
vi.mock('@/components/bots/BotAgentLaunchPicker', () => ({
  BotAgentLaunchPicker: ({
    value,
    choices,
    onChange
  }: {
    value: { agent: string }
    choices: readonly string[]
    onChange: (setup: { agent: string; launch?: unknown }) => void
  }) => (
    <select
      aria-label={`Fallback ${value.agent}`}
      value={value.agent}
      onChange={(event) =>
        onChange({ agent: event.target.value, launch: { model: `${event.target.value}-model` } })
      }
    >
      {choices.map((agent) => (
        <option key={agent} value={agent}>
          {agent}
        </option>
      ))}
    </select>
  )
}))

const choices: BotAgent[] = ['claude', 'codex', 'gemini', 'cursor', 'opencode', 'pi']
const update = vi.fn(async () => null)

// The picker stands in for the host's menu, so the section never reads it.
const MENU: NewTabAgentMenuModel = { state: 'loading', placeholderCount: 0 }

function section(fallbacks: Bot['fallbacks']) {
  const bot = makeTestBot({
    id: 'bot_research',
    name: 'Research desk',
    agent: 'claude',
    launch: { model: 'opus' },
    ...(fallbacks ? { fallbacks } : {})
  })
  return render(<BotFallbacksSection bot={bot} model={MENU} choices={choices} update={update} />)
}

afterEach(() => {
  cleanup()
  update.mockClear()
})

describe('Settings › Bots › Agent and model › Fallbacks', () => {
  it('shows the primary as set above, then each fallback in order with its own setup', () => {
    section([
      { agent: 'codex', launch: { model: 'gpt-6.3', options: { effort: 'high' } } },
      { agent: 'gemini' }
    ])
    expect(screen.getByText('Fallbacks')).toBeTruthy()
    expect(screen.getByText('Primary · set above')).toBeTruthy()
    expect(screen.getByText('2 of 4')).toBeTruthy()
    // No fallback may switch to the primary or to another row's agent.
    const first = screen.getByRole('combobox', { name: 'Fallback codex' })
    expect([...first.querySelectorAll('option')].map((option) => option.value)).toEqual([
      'codex',
      'cursor',
      'opencode',
      'pi'
    ])
    expect(screen.getByRole('button', { name: 'Move Codex up' }).hasAttribute('disabled')).toBe(
      true
    )
    expect(screen.getByRole('button', { name: 'Move Gemini down' }).hasAttribute('disabled')).toBe(
      true
    )
  })

  it('adds the next free agent, never the primary, and stops at four', () => {
    section(undefined)
    fireEvent.click(screen.getByRole('button', { name: /Add fallback/ }))
    expect(update).toHaveBeenLastCalledWith({ fallbacks: [{ agent: 'codex' }] })
    update.mockClear()
    cleanup()
    section([{ agent: 'codex' }, { agent: 'gemini' }, { agent: 'cursor' }, { agent: 'opencode' }])
    expect(screen.getByText('4 of 4')).toBeTruthy()
    expect(screen.getByRole('button', { name: /Add fallback/ }).hasAttribute('disabled')).toBe(true)
  })

  it('reorders, removes and changes a fallback, keeping each step’s model and effort', () => {
    const codex = {
      agent: 'codex' as const,
      launch: { model: 'gpt-6.3', options: { effort: 'high' } }
    }
    section([codex, { agent: 'gemini' }])
    fireEvent.click(screen.getByRole('button', { name: 'Move Gemini up' }))
    expect(update).toHaveBeenLastCalledWith({ fallbacks: [{ agent: 'gemini' }, codex] })
    fireEvent.click(screen.getByRole('button', { name: 'Remove Codex' }))
    expect(update).toHaveBeenLastCalledWith({ fallbacks: [{ agent: 'gemini' }] })
    fireEvent.change(screen.getByRole('combobox', { name: 'Fallback gemini' }), {
      target: { value: 'pi' }
    })
    expect(update).toHaveBeenLastCalledWith({
      fallbacks: [codex, { agent: 'pi', launch: { model: 'pi-model' } }]
    })
  })

  it('clears the chain when the last fallback goes', () => {
    section([{ agent: 'codex' }])
    fireEvent.click(screen.getByRole('button', { name: 'Remove Codex' }))
    expect(update).toHaveBeenLastCalledWith({ fallbacks: null })
  })
})
