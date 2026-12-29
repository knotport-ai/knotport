// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { NumericPhrase, NumericText } from './numeric-text'

afterEach(cleanup)

it('reserves its widest form while only the value is in the page', () => {
  const { container, rerender } = render(<NumericText value="7%" reserve="100%" />)
  const slot = container.firstElementChild
  expect(slot?.getAttribute('data-reserve')).toBe('100%')
  expect(slot?.className).toContain('tabular-nums')
  expect(slot?.className).toContain('after:content-[attr(data-reserve)]')
  expect(slot?.textContent).toBe('7%')
  rerender(<NumericText value="42%" reserve="100%" />)
  expect(container.firstElementChild).toBe(slot)
  expect(screen.getByText('42%').parentElement).toBe(slot)
})

it('aligns the value to either side of the reserved width', () => {
  const { container, rerender } = render(<NumericText value={7} reserve="999" />)
  expect(container.firstElementChild?.classList.contains('items-end')).toBe(true)
  rerender(<NumericText value={7} reserve="999" align="start" />)
  expect(container.firstElementChild?.classList.contains('items-start')).toBe(true)
})

it('puts the number where each language wants it', () => {
  const { container, rerender } = render(
    <NumericPhrase sentence={(number) => `Downloading ${number}`} value="7%" reserve="100%" />
  )
  expect(container.textContent).toBe('Downloading 7%')
  rerender(
    <NumericPhrase sentence={(number) => `${number} downloaded`} value="42%" reserve="100%" />
  )
  expect(container.textContent).toBe('42% downloaded')
  expect(container.querySelector('[data-slot="numeric-text"]')?.textContent).toBe('42%')
})
