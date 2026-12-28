// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { SwapLabel, SwapSlot } from './swap-label'

afterEach(cleanup)

const OPTIONS = { idle: 'Copy', copied: 'Copied', failed: 'Could not copy' }

describe('SwapLabel', () => {
  it('lays out every option in one cell and shows only the active one', () => {
    const { rerender } = render(<SwapLabel active="idle" options={OPTIONS} />)
    const options = Object.values(OPTIONS).map((text) => screen.getByText(text))
    for (const option of options) {
      expect(option.className).toContain('col-start-1 row-start-1')
    }
    const shown = (): (string | null)[] =>
      options.filter((option) => !option.inert).map((option) => option.textContent)
    expect(shown()).toEqual(['Copy'])
    rerender(<SwapLabel active="failed" options={OPTIONS} />)
    expect(shown()).toEqual(['Could not copy'])
    // The same elements, so the slot keeps the size of the largest.
    expect(Object.values(OPTIONS).map((text) => screen.getByText(text))).toEqual(options)
  })

  it('names a button after the active option only', () => {
    render(
      <button type="button">
        <SwapLabel active="copied" options={OPTIONS} />
      </button>
    )
    expect(screen.getByRole('button', { name: 'Copied' })).toBeTruthy()
  })
})

describe('SwapSlot', () => {
  it('keeps an absent control mounted but out of reach', () => {
    const view = (present: boolean) => (
      <SwapSlot present={present}>
        <button type="button">Remove photo</button>
      </SwapSlot>
    )
    const { rerender } = render(view(false))
    const button = screen.getByText('Remove photo')
    const slot = button.parentElement
    expect(screen.queryByRole('button')).toBeNull()
    expect(slot?.inert).toBe(true)
    expect(slot?.className).toContain('invisible')
    rerender(view(true))
    expect(screen.getByRole('button', { name: 'Remove photo' })).toBe(button)
    expect(slot?.inert).toBe(false)
    expect(slot?.className).not.toContain('invisible')
  })
})
