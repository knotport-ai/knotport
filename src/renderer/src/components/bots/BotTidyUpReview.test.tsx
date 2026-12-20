// @vitest-environment happy-dom

import '@testing-library/jest-dom/vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Popover } from '@/components/ui/popover'
import { BotTidyUpReview, tidyUpRunMeta } from './BotTidyUpReview'

function runThatRead(chats: number): Parameters<typeof tidyUpRunMeta>[0] {
  return {
    at: new Date(2026, 11, 1, 13, 55).getTime(),
    tookMs: 2 * 60_000,
    chats,
    rowId: null,
    learned: [],
    replaced: [],
    filed: [],
    moved: 0,
    merged: 0,
    undone: false
  }
}

describe('tidyUpRunMeta', () => {
  it('uses the singular for one chat and the plural otherwise', () => {
    expect(tidyUpRunMeta(runThatRead(1)).split(' · ')[1]).toBe('read 1 chat')
    expect(tidyUpRunMeta(runThatRead(2)).split(' · ')[1]).toBe('read 2 chats')
  })
})

describe('Dream review', () => {
  it('places a single Learned caption above aligned rows with transparent expanded states', () => {
    const learned = [
      'Verify the rollback procedure.',
      'Capture walkthroughs at native resolution.',
      'Check keyboard navigation.'
    ]
    render(
      <Popover defaultOpen>
        <BotTidyUpReview
          run={{
            ...runThatRead(2),
            learned,
            replaced: ['Skip the rollback procedure.'],
            filed: [{ topic: 'release', count: 1 }]
          }}
          onUndo={() => {}}
        />
      </Popover>
    )

    const caption = screen.getByRole('heading', { name: 'Learned' })
    expect(caption).toHaveClass('text-settings-caption', 'text-muted-foreground', 'px-2')
    expect(caption.className).not.toContain('bg-')
    const list = screen.getByRole('list', { name: 'Learned' })
    expect(list.previousElementSibling).toBe(caption)
    const rows = within(list).getAllByRole('button')
    expect(rows.map((row) => row.textContent)).toEqual(learned)
    for (const row of rows) {
      expect(row.firstElementChild?.textContent).toBe(row.textContent)
      expect(row.lastElementChild).toHaveAttribute('aria-hidden', 'true')
      expect(row).toHaveClass('px-2', 'grid-cols-[minmax(0,1fr)_0.875rem]')
      expect(row).toHaveClass('hover:bg-modal-tonal-surface-hover')
      expect(row).toHaveClass('focus-visible:bg-modal-tonal-surface-hover')
      fireEvent.click(row)
      expect(row).toHaveAttribute('aria-expanded', 'true')
      expect(row.className.split(/\s+/).filter((name) => name.startsWith('bg-'))).toEqual([])
    }
    const replaced = within(screen.getByRole('list', { name: 'Replaced' })).getByRole('button')
    fireEvent.click(replaced)
    expect(replaced.className.split(/\s+/).filter((name) => name.startsWith('bg-'))).toEqual([])
    const filed = within(screen.getByRole('list', { name: 'Filed' })).getByRole('listitem')
    expect(filed.className).not.toContain('bg-')
  })
})
