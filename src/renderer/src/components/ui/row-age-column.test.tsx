// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { RowAgeColumn, rowAgeSizerText } from './row-age-column'

afterEach(cleanup)

const AGES = ['now', '9m', '37m', '54m', '1h', '12h', '2d', '12d', '14d'] as const

function column(age: string, unread?: boolean, unreadLabel?: string) {
  const { container } = render(
    <RowAgeColumn unread={unread} unreadLabel={unreadLabel}>
      {age}
    </RowAgeColumn>
  )
  const root = container.querySelector<HTMLElement>('[data-row-age-column]')!
  return {
    root,
    dot: root.querySelector<HTMLElement>('[data-row-age-dot]'),
    age: root.querySelector<HTMLElement>('[data-row-age]')!
  }
}

describe('rowAgeSizerText', () => {
  it('sizes the column by now and the widest two-digit minutes, hours and days', () => {
    expect(rowAgeSizerText('en')).toBe('now\n59m\n23h\n99d')
  })

  it('sizes the column in the UI language, one everyday age per line', () => {
    const lines = rowAgeSizerText('zh-CN').split('\n')
    expect(lines).toHaveLength(4)
    expect(lines[0]).not.toBe('now')
    expect(lines.slice(1).every((line) => /\d/.test(line))).toBe(true)
  })
})

describe('RowAgeColumn', () => {
  it.each(AGES)('keeps %s in the same right-aligned tabular column as every other age', (age) => {
    const { age: label } = column(age)
    const reference = column('9m').age
    expect(label.textContent).toBe(age)
    expect(label.className).toBe(reference.className)
    expect(label.dataset.rowAgeSizer).toBe(rowAgeSizerText('en'))
    for (const token of [
      'tabular-nums',
      'text-xs',
      'text-muted-foreground',
      'items-end',
      'shrink-0',
      'whitespace-nowrap',
      'before:invisible',
      'before:h-0',
      'before:whitespace-pre',
      'before:text-xs',
      'before:content-[attr(data-row-age-sizer)]'
    ]) {
      expect(label.classList.contains(token)).toBe(true)
    }
  })

  it('reserves the dot slot on read rows, so the dot axis and the age edge never move', () => {
    for (const age of AGES) {
      for (const unread of [true, false]) {
        const { root, dot, age: label } = column(age, unread)
        expect(root.firstElementChild).toBe(dot)
        expect(dot?.nextElementSibling).toBe(label)
        expect(dot?.classList.contains('size-1.5')).toBe(true)
        expect(dot?.classList.contains('shrink-0')).toBe(true)
        expect(dot?.dataset.rowAgeDot).toBe(unread ? 'unread' : 'read')
        expect(dot?.classList.contains('bg-foreground')).toBe(unread)
        cleanup()
      }
    }
  })

  it('draws the smaller age of a compact list in the same structure', () => {
    const { container } = render(<RowAgeColumn compact>37m</RowAgeColumn>)
    const age = container.querySelector<HTMLElement>('[data-row-age]')!
    expect(age.classList.contains('text-2xs')).toBe(true)
    expect(age.classList.contains('text-xs')).toBe(false)
    expect(age.className.replace('text-2xs', 'text-xs')).toBe(column('37m').age.className)
    // Its column is sized at the regular age's size, so compact and full rows share one dot axis.
    expect(age.classList.contains('before:text-xs')).toBe(true)
  })

  it('leaves the slot out of rows that never carry a dot', () => {
    const { root, dot, age } = column('37m')
    expect(dot).toBeNull()
    expect(root.firstElementChild).toBe(age)
  })

  it('keeps the dot decorative unless it is given a label', () => {
    const quiet = column('1h', true)
    expect(quiet.dot?.getAttribute('aria-hidden')).toBe('true')
    expect(quiet.dot?.getAttribute('role')).toBeNull()
    cleanup()

    const named = column('1h', true, 'New since you looked')
    expect(named.dot?.getAttribute('role')).toBe('img')
    expect(named.dot?.getAttribute('aria-label')).toBe('New since you looked')
    expect(named.dot?.hasAttribute('aria-hidden')).toBe(false)
    cleanup()

    const read = column('1h', false, 'New since you looked')
    expect(read.dot?.getAttribute('aria-hidden')).toBe('true')
    expect(read.dot?.getAttribute('aria-label')).toBeNull()
  })

  it('adds no text beyond the age itself', () => {
    const { root } = column('12d', true)
    expect(root.textContent).toBe('12d')
  })
})
