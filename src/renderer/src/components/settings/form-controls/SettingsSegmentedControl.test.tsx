// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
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
})
