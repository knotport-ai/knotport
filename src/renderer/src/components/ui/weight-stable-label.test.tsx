// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { Bell } from 'lucide-react'
import { afterEach, describe, expect, it } from 'vitest'
import { WeightStableLabel, withWeightStableText } from './weight-stable-label'

afterEach(cleanup)

const label = (): HTMLElement => {
  const element = document.querySelector<HTMLElement>('[data-slot="weight-stable-label"]')
  if (!element) {
    throw new Error('No label')
  }
  return element
}

describe('WeightStableLabel', () => {
  it('repeats its text for the reserved weight without a second copy in the page', () => {
    render(<WeightStableLabel>General</WeightStableLabel>)
    expect(label().dataset.label).toBe('General')
    expect(label().style.getPropertyValue('--weight-reserve')).toBe('600')
    expect(label().classList.contains('weight-reserve')).toBe(true)
    expect(label().textContent).toBe('General')
  })

  it('joins text and numbers, and takes the words from `text` once an element is among them', () => {
    const { rerender } = render(<WeightStableLabel weight={500}>Items {3}</WeightStableLabel>)
    expect(label().dataset.label).toBe('Items 3')
    expect(label().style.getPropertyValue('--weight-reserve')).toBe('500')
    rerender(
      <WeightStableLabel text="General">
        <mark>Gen</mark>eral
      </WeightStableLabel>
    )
    expect(label().dataset.label).toBe('General')
    expect(label().textContent).toBe('General')
  })

  it('cuts the words, not the box, when it truncates', () => {
    render(
      <WeightStableLabel block truncate>
        A long name
      </WeightStableLabel>
    )
    expect(label().classList.contains('weight-reserve-block')).toBe(true)
    expect(label().classList.contains('truncate')).toBe(false)
    expect(screen.getByText('A long name').classList.contains('truncate')).toBe(true)
  })
})

describe('withWeightStableText', () => {
  it('wraps each run of text and leaves the elements between them alone', () => {
    const { container } = render(
      <div>
        {withWeightStableText([<Bell key="icon" />, 'Queue ', 2, <b key="count">9</b>], 500)}
      </div>
    )
    const parts = [...(container.firstElementChild?.children ?? [])]
    expect(parts.map((part) => part.tagName.toLowerCase())).toEqual(['svg', 'span', 'b'])
    expect(label().dataset.label).toBe('Queue 2')
  })
})
