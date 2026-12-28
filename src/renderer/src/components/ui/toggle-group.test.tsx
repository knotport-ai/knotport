// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { ToggleGroup, ToggleGroupItem } from './toggle-group'

afterEach(cleanup)

type Look = Pick<ComponentProps<typeof ToggleGroup>, 'variant' | 'size' | 'density' | 'thumb'>

/** The classes of a three-item group's items, at the spacing a caller gets without asking: 0. */
function itemClasses(look: Look): string[][] {
  render(
    <ToggleGroup type="single" value="middle" {...look}>
      <ToggleGroupItem value="first">First</ToggleGroupItem>
      <ToggleGroupItem value="middle">Middle</ToggleGroupItem>
      <ToggleGroupItem value="last">Last</ToggleGroupItem>
    </ToggleGroup>
  )
  const items = screen.getAllByRole('radio')
  expect(items.map((item) => item.dataset.spacing)).toEqual(['0', '0', '0'])
  return items.map((item) => [...item.classList])
}

const joined = (name: string): boolean => name.startsWith('data-[spacing=0]:')

describe('ToggleGroupItem at spacing 0', () => {
  it.each<Look>([
    { variant: 'segmented-pill' },
    { variant: 'segmented-pill', thumb: 'soft' },
    { variant: 'segmented-pill', thumb: 'soft', size: 'xs', density: 'compact' },
    { variant: 'segmented-card' }
  ])('keeps every corner of a segment round: %o', (look) => {
    for (const classes of itemClasses(look)) {
      expect(classes.filter(joined)).toEqual([])
      expect(classes.filter((name) => name.includes('rounded'))).toEqual(['rounded-sm'])
    }
  })

  it.each<Look>([{ variant: 'segmented' }, { variant: 'underline' }])(
    'leaves the other borderless looks alone: %o',
    (look) => {
      expect(itemClasses(look).flat().filter(joined)).toEqual([])
    }
  )

  it('lets no size rule override the padding or the thumb shadow of a pill', () => {
    for (const classes of itemClasses({ variant: 'segmented-pill', thumb: 'soft', size: 'xs' })) {
      expect(classes).toContain('px-2')
      expect(classes).toContain('data-[state=on]:shadow-xs')
      expect(classes.filter((name) => name.startsWith('data-[size=xs]:'))).toEqual([])
    }
  })

  it.each<Look>([{}, { variant: 'default' }, { variant: 'outline' }])(
    'still joins touching buttons into one bar: %o',
    (look) => {
      for (const classes of itemClasses(look)) {
        expect(classes).toEqual(
          expect.arrayContaining([
            'data-[spacing=0]:rounded-none',
            'data-[spacing=0]:shadow-none',
            'data-[spacing=0]:first:rounded-l-md',
            'data-[spacing=0]:last:rounded-r-md'
          ])
        )
      }
    }
  )
})
