// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { makeTestBotItem } from '../../../../../shared/bots/bot-item.test-fixture'
import type { BotItemEvent } from '../../../../../shared/bots/bot-items'
import { fixtureCos } from '../../../component-fixtures/fixture-bot-panel'
import { BotItemActivityList } from './BotItemActivityList'
import { isBotItemTextEdit } from './BotItemEditCard'

afterEach(cleanup)

const AGENT = { kind: 'bot', botId: fixtureCos.id, chatId: 'chat-home' } as const
const ITEM = makeTestBotItem(1, { owner: { botId: fixtureCos.id, name: fixtureCos.name } })
const AT = new Date(2026, 11, 26, 7, 2).getTime()

function edit(data: BotItemEvent['data'], actor: BotItemEvent['actor'] = AGENT): BotItemEvent {
  return { id: 'e5', kind: 'edited', actor, data, at: AT }
}

function show(...events: BotItemEvent[]) {
  return render(
    <TooltipProvider>
      <BotItemActivityList bot={fixtureCos} item={ITEM} events={events} />
    </TooltipProvider>
  )
}

const card = (container: HTMLElement) =>
  container.querySelector<HTMLElement>('[data-item-activity-edit]')!
const row = (field: string) =>
  screen.getByRole('button', { name: `${fixtureCos.name} changed ${field}` })

describe('an edit in Activity', () => {
  it("is one compact card with the editor's face, name, a pencil and the time", () => {
    const { container } = show(
      edit({ fields: { doneMeans: { from: 'Merged', to: 'Merged and tagged' } } })
    )
    const shown = within(card(container))
    expect(shown.getByText(fixtureCos.name)).toBeTruthy()
    expect(shown.getByRole('img', { name: 'Edited' })).toBeTruthy()
    expect(card(container).querySelector('time')).not.toBeNull()
    // The row names the field as a sentence does, capitalized by its style ("Done means").
    const label = within(row('done means')).getByText('done means')
    expect(label.className).toContain('first-letter:uppercase')
  })

  it('keeps each field closed until opened, then shows it before and after', () => {
    show(edit({ fields: { doneMeans: { from: 'Merged', to: 'Merged and tagged' } } }))
    const toggle = row('done means')
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByText('Merged and tagged')).toBeNull()

    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    const region = screen.getByRole('region', { name: `${fixtureCos.name} changed done means` })
    expect(toggle.getAttribute('aria-controls')).toBe(region.id)
    expect(region.querySelector('del')?.textContent).toBe('Before: Merged')
    expect(region.querySelector('ins')?.textContent).toBe('After: Merged and tagged')

    fireEvent.click(toggle)
    expect(screen.queryByRole('region')).toBeNull()
  })

  it('shows every field of one edit in the same card, in a steady order, each opening alone', () => {
    const { container } = show(
      edit({
        fields: {
          doneMeans: { from: null, to: 'Released' },
          title: { from: 'Fix B', to: 'Merge fix B' },
          description: { from: 'Old notes', to: null }
        }
      })
    )
    expect(container.querySelectorAll('[data-item-activity-edit]')).toHaveLength(1)
    const fields = [...card(container).querySelectorAll('[data-item-edit-field]')].map((el) =>
      el.getAttribute('data-item-edit-field')
    )
    expect(fields).toEqual(['title', 'description', 'doneMeans'])

    fireEvent.click(row('description'))
    const region = screen.getByRole('region')
    expect(region.textContent).toBe('Before: Old notesCleared')
    expect(row('title').getAttribute('aria-expanded')).toBe('false')
  })

  it('shows a yes-or-no change of the same edit as a sentence above its rows', () => {
    const { container } = show(
      edit({ fields: { title: { from: 'A', to: 'B' }, autoClose: { from: true, to: false } } })
    )
    const text = card(container).textContent ?? ''
    const sentence = text.indexOf('took back letting the bot close this')
    expect(sentence).toBeGreaterThan(-1)
    expect(sentence).toBeLessThan(text.indexOf('title'))
  })

  it("names the owner's own edit as theirs", () => {
    const { container } = show(
      edit({ fields: { title: { from: 'A', to: 'B' } } }, { kind: 'owner' })
    )
    const toggle = within(card(container)).getByRole('button', { name: /changed title$/ })
    expect(toggle.getAttribute('aria-label')?.startsWith(fixtureCos.name)).toBe(false)
  })
})

describe('older edits', () => {
  it('reads a bare new value as an after with nothing struck through', () => {
    show(edit({ fields: { doneMeans: 'Released' } }))
    fireEvent.click(row('done means'))
    const region = screen.getByRole('region')
    expect(region.querySelector('del')).toBeNull()
    expect(region.querySelector('ins')?.textContent).toBe('After: Released')
  })

  it('shows a field named without its values as a row with nothing to open', () => {
    show(edit({ fields: ['title'] }))
    const toggle = row('title')
    expect(toggle.hasAttribute('disabled')).toBe(true)
    expect(toggle.hasAttribute('aria-expanded')).toBe(false)
  })

  it('leaves an edit of only yes-or-no fields to its plain sentence', () => {
    const flagsOnly = edit({ fields: { selfClosing: { from: false, to: true } } })
    expect(isBotItemTextEdit(flagsOnly)).toBe(false)
    const { container } = show(flagsOnly)
    expect(container.querySelector('[data-item-activity-edit]')).toBeNull()
  })
})
