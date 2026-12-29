// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { SettingsRow, SettingsSaveFeedback } from './SettingsFormControls'

afterEach(cleanup)

const row = (): HTMLElement => {
  const element = document.querySelector<HTMLElement>('[data-settings-row]')
  if (!element) {
    throw new Error('No row')
  }
  return element
}
const hint = (): HTMLElement | null =>
  document.querySelector<HTMLElement>('[data-slot="field-hint-row"]')

describe('SettingsRow', () => {
  it('keeps a line for an error it declares, and the same padding once it shows', () => {
    const { rerender } = render(<SettingsRow label="Website" error={undefined} control={null} />)
    expect(hint()).not.toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
    const atRest = row().className
    rerender(<SettingsRow label="Website" error="Enter a full URL." control={null} />)
    expect(screen.getByRole('alert').textContent).toBe('Enter a full URL.')
    expect(row().className).toBe(atRest)
  })

  it('shows the error in the place of the description, which stays laid out but silent', () => {
    render(
      <SettingsRow label="Handle" description="Shown to others." error="Taken." control={null} />
    )
    const description = screen.getByText('Shown to others.')
    expect(description.getAttribute('aria-hidden')).toBe('true')
    expect(description.classList.contains('invisible')).toBe(true)
    expect(screen.getByRole('alert').closest('[data-slot="field-hint-row"]')).toBe(
      description.parentElement
    )
  })

  it('adds no empty line to a row that has neither', () => {
    render(<SettingsRow label="Sound" control={null} />)
    expect(hint()).toBeNull()
    expect(row().classList.contains('py-2')).toBe(true)
  })
})

describe('SettingsSaveFeedback', () => {
  it('lays out both messages and exposes only the current one', () => {
    const feedback = (saved: boolean) => (
      <SettingsSaveFeedback saved={saved} hint="Update your profile." confirmation="All saved." />
    )
    const { rerender } = render(feedback(false))
    const hidden = (text: string) => screen.getByText(text).closest('[aria-hidden="true"]')
    expect(hidden('Update your profile.')).toBeNull()
    expect(hidden('All saved.')).not.toBeNull()
    rerender(feedback(true))
    expect(hidden('Update your profile.')).not.toBeNull()
    expect(hidden('All saved.')).toBeNull()
  })
})
