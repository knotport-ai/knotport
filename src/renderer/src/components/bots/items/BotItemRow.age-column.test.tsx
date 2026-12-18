// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { makeTestBotItem } from '../../../../../shared/bots/bot-item.test-fixture'
import { BotItemRow } from './BotItemRow'

afterEach(cleanup)

const NOW = 100 * 24 * 60 * 60_000
const MINUTE = 60_000

/** The owner's list: ages of every width, read and unread rows interleaved. */
const ROWS = [
  { age: 'now', ago: 20_000, unseen: true },
  { age: '9m', ago: 9 * MINUTE, unseen: true },
  { age: '9m', ago: 9 * MINUTE + 30_000, unseen: false },
  { age: '37m', ago: 37 * MINUTE, unseen: true },
  { age: '39m', ago: 39 * MINUTE, unseen: false },
  { age: '54m', ago: 54 * MINUTE, unseen: true },
  { age: '1h', ago: 61 * MINUTE, unseen: false },
  { age: '12h', ago: 12 * 60 * MINUTE, unseen: true },
  { age: '2d', ago: 2 * 24 * 60 * MINUTE, unseen: false },
  { age: '12d', ago: 12 * 24 * 60 * MINUTE, unseen: true },
  { age: '14d', ago: 14 * 24 * 60 * MINUTE, unseen: false }
] as const

function renderList(compact: boolean, person: string | null = null) {
  const rows = ROWS.map((row, index) => ({
    unseen: row.unseen,
    item: makeTestBotItem(index + 1, {
      title: `A long item title that truncates before the age ${index}`,
      status: compact ? 'needs_you' : 'working',
      lastActivityAt: NOW - row.ago
    })
  }))
  const { container } = render(
    <TooltipProvider>
      {rows.map(({ item, unseen }) => (
        <BotItemRow
          key={item.uid}
          item={item}
          compact={compact}
          stale={false}
          snoozing={{ snooze: () => {}, pick: () => {}, dialog: null }}
          unseen={unseen}
          selected={false}
          selecting={false}
          now={NOW}
          person={person}
          onSelect={() => {}}
          onAction={() => {}}
        />
      ))}
    </TooltipProvider>
  )
  return [...container.querySelectorAll<HTMLElement>('[data-bot-item]')].map((row) => {
    const columns = row.querySelectorAll<HTMLElement>('[data-row-age-column]')
    expect(columns).toHaveLength(1)
    const column = columns[0]!
    return {
      column,
      dot: column.querySelector<HTMLElement>('[data-row-age-dot]')!,
      age: column.querySelector<HTMLElement>('[data-row-age]')!
    }
  })
}

describe('BotItemRow age column', () => {
  it.each([
    ['full', false],
    ['compact', true]
  ] as const)(
    'puts every %s row’s dot and age in one shared column, read or unread',
    (_, compact) => {
      const rows = renderList(compact)
      expect(rows).toHaveLength(ROWS.length)
      rows.forEach(({ column, dot, age }, index) => {
        expect(age.textContent).toBe(ROWS[index]!.age)
        // The slot stays on read rows, right before the age, so neither the dot nor the age moves.
        expect(dot.dataset.rowAgeDot).toBe(ROWS[index]!.unseen ? 'unread' : 'read')
        expect(dot.classList.contains('bg-foreground')).toBe(ROWS[index]!.unseen)
        expect(dot.getAttribute('aria-hidden')).toBe('true')
        expect(column.firstElementChild).toBe(dot)
        expect(dot.nextElementSibling).toBe(age)
        expect(age.classList.contains('tabular-nums')).toBe(true)
        expect(age.classList.contains('items-end')).toBe(true)
        expect(age.classList.contains(compact ? 'text-2xs' : 'text-xs')).toBe(true)
        // Nothing about the column depends on the age's text.
        expect(column.className).toBe(rows[0]!.column.className)
        expect(dot.className.replace(' bg-foreground', '')).toBe('size-1.5 shrink-0 rounded-full')
        expect(age.className).toBe(rows[0]!.age.className)
        expect(age.dataset.rowAgeSizer).toBe(rows[0]!.age.dataset.rowAgeSizer)
      })
    }
  )

  it('names the person before the dot, so a name of any length leaves the dot axis alone', () => {
    const rows = renderList(false, 'Mira')
    for (const { column } of rows) {
      const person = column.previousElementSibling
      expect(person?.textContent).toBe('Mira')
    }
  })

  it('keeps a snoozed row’s wake time in the same column, its dot right before it', () => {
    const { container } = render(
      <TooltipProvider>
        <BotItemRow
          item={makeTestBotItem(3, {
            status: 'planned',
            snoozedUntil: NOW + 2 * 60 * MINUTE,
            lastActivityAt: NOW - MINUTE
          })}
          stale={false}
          snoozed
          snoozing={{ snooze: () => {}, pick: () => {}, dialog: null }}
          unseen
          selected={false}
          selecting={false}
          now={NOW}
          onSelect={() => {}}
          onAction={() => {}}
        />
      </TooltipProvider>
    )
    const column = container.querySelector<HTMLElement>('[data-row-age-column]')!
    expect(column.querySelector('[data-row-age-dot]')?.getAttribute('data-row-age-dot')).toBe(
      'unread'
    )
    expect(column.querySelector('[data-row-age]')?.textContent).toMatch(/^until /)
  })
})
