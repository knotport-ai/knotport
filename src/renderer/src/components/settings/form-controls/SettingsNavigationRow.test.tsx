// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { SettingsNavigationRow } from './SettingsNavigationRow'

afterEach(cleanup)

const slot = (): HTMLElement | null =>
  document.querySelector<HTMLElement>('[data-settings-row-value]')
const noop = (): void => {}

describe('SettingsNavigationRow', () => {
  it('holds a place for a value that is still loading, then shows it on one line', () => {
    const { rerender } = render(
      <SettingsNavigationRow title="Folder" valueLoading onClick={noop} />
    )
    const reserved = slot()?.className
    expect(screen.getByRole('button', { name: 'Folder' }).getAttribute('aria-busy')).toBe('true')
    expect(slot()?.querySelector('[data-slot="skeleton"]')).not.toBeNull()

    rerender(<SettingsNavigationRow title="Folder" value="One folder" onClick={noop} />)
    const value = screen.getByText('One folder')
    expect(screen.getByRole('button').hasAttribute('aria-busy')).toBe(false)
    expect(slot()?.querySelector('[data-slot="skeleton"]')).toBeNull()
    expect(slot()?.className).toBe(reserved)
    expect(value.classList.contains('truncate')).toBe(true)
    expect(value.title).toBe('One folder')
  })

  it('keeps the place of a declared value that is not known yet, without a loading bar', () => {
    render(<SettingsNavigationRow title="Worktrees" value={undefined} onClick={noop} />)
    expect(slot()).not.toBeNull()
    expect(document.querySelector('[data-slot="skeleton"]')).toBeNull()
  })

  it('leaves the whole row to the words when there is no value', () => {
    render(<SettingsNavigationRow title="Advanced" onClick={noop} />)
    expect(slot()).toBeNull()
  })
})
