// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { BotMemoryPanel } from './BotMemoryPanel'

vi.mock('./BotMemoryList', () => ({ BotMemoryList: () => <p>Facts</p> }))
vi.mock('./BotMemoryHistory', () => ({ BotMemoryHistory: () => <p>Changes</p> }))

afterEach(cleanup)

it('switches between what the bot knows and its history on an underlined row', () => {
  render(
    <BotMemoryPanel
      bot={{ hostId: 'local', id: 'bot-1' }}
      file={{
        disk: '# Memory\n\n- 2026-11-06 Releases go out on Tuesdays\n',
        refresh: async () => {}
      }}
    >
      <p>Topics</p>
    </BotMemoryPanel>
  )
  const facts = screen.getByRole('tab', { name: 'What it knows 1' })
  const history = screen.getByRole('tab', { name: 'History' })
  expect(screen.getByRole('tablist').dataset.variant).toBe('line')
  expect(facts.getAttribute('aria-selected')).toBe('true')
  expect(screen.getByText('Facts')).toBeTruthy()
  expect(screen.getByText('Topics')).toBeTruthy()
  // The active label turns medium in a box already that wide.
  for (const [tab, words] of [
    [facts, 'What it knows'],
    [history, 'History']
  ] as const) {
    const label = tab.querySelector<HTMLElement>('[data-slot="weight-stable-label"]')
    expect(label?.dataset.label).toBe(words)
  }
  fireEvent.mouseDown(history, { button: 0 })
  expect(history.getAttribute('aria-selected')).toBe('true')
  expect(screen.getByText('Changes')).toBeTruthy()
  expect(screen.queryByText('Facts')).toBeNull()
})
