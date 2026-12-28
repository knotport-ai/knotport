// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SettingsSegmentedControl } from './SettingsSegmentedControl'

afterEach(cleanup)

describe('SettingsSegmentedControl', () => {
  it('reserves the picked weight for every text segment and leaves other labels as they are', () => {
    render(
      <SettingsSegmentedControl
        value="off"
        onChange={() => {}}
        options={[
          { value: 'off', label: 'Off' },
          { value: 'two', label: 2 },
          { value: 'icon', label: <svg data-testid="icon" />, ariaLabel: 'Icon' }
        ]}
      />
    )
    for (const [name, text] of [
      ['Off', 'Off'],
      ['2', '2']
    ]) {
      const label = screen
        .getByRole('radio', { name })
        .querySelector<HTMLElement>('[data-slot="weight-stable-label"]')
      expect(label?.dataset.label).toBe(text)
      expect(label?.style.getPropertyValue('--weight-reserve')).toBe('500')
    }
    expect(screen.getByTestId('icon').parentElement).toBe(
      screen.getByRole('radio', { name: 'Icon' })
    )
  })
  const sizes = ['Small', 'Medium', 'Large'].map((label) => ({ value: label, label }))
  const tabStops = (): (string | null)[] =>
    screen
      .getAllByRole('radio')
      .filter((radio) => radio.tabIndex === 0)
      .map((radio) => radio.textContent)

  it('picks with arrows, or only moves with them where a pick costs something', () => {
    const onChange = vi.fn()
    const control = (arrowKeys?: 'focus') => (
      <SettingsSegmentedControl
        value="Small"
        onChange={onChange}
        options={sizes}
        arrowKeys={arrowKeys}
      />
    )
    const { rerender } = render(control())
    const [small, medium] = screen.getAllByRole('radio')
    small.focus()
    fireEvent.keyDown(small, { key: 'ArrowRight' })
    expect(onChange.mock.calls).toEqual([['Medium']])
    medium.blur()
    rerender(control('focus'))
    small.focus()
    fireEvent.keyDown(small, { key: 'ArrowRight' })
    expect(document.activeElement).toBe(medium)
    expect(onChange).toHaveBeenCalledTimes(1)
    // Tab leaves from where the arrows got to, and comes back to the picked segment.
    expect(tabStops()).toEqual(['Medium'])
    act(() => medium.blur())
    expect(tabStops()).toEqual(['Small'])
  })

  it('takes no press or arrow while the whole choice is off', () => {
    const onChange = vi.fn()
    render(<SettingsSegmentedControl value="Small" onChange={onChange} options={sizes} disabled />)
    for (const radio of screen.getAllByRole('radio')) {
      expect(radio.hasAttribute('disabled')).toBe(true)
      fireEvent.click(radio)
      fireEvent.keyDown(radio, { key: 'ArrowRight' })
    }
    expect(onChange).not.toHaveBeenCalled()
  })
})
