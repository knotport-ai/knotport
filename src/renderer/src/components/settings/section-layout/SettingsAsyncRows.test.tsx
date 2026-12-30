// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { useEffect } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SettingsRow } from '../form-controls/SettingsFormControls'
import { SettingsAsyncRows } from './SettingsAsyncRows'
import { SettingsConditional } from './SettingsConditional'

beforeEach(() => window.localStorage.clear())
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const rowCount = (): number => document.querySelectorAll('[data-settings-row]').length

function list(devices: string[] | null): React.JSX.Element {
  return (
    <SettingsAsyncRows
      list="devices"
      loaded={devices !== null}
      rowCount={devices?.length ?? 0}
      loadingLabel="Loading devices"
    >
      {devices?.map((device) => (
        <SettingsRow key={device} label={device} control={null} />
      ))}
    </SettingsAsyncRows>
  )
}

describe('SettingsAsyncRows', () => {
  it('holds three rows and says what is loading, then shows the rows alone', () => {
    const { rerender } = render(list(null))
    expect(rowCount()).toBe(3)
    expect(screen.getByRole('status').textContent).toBe('Loading devices')
    rerender(list(['Devbox', 'Laptop']))
    expect(rowCount()).toBe(2)
    expect(screen.queryByRole('status')).toBeNull()
    expect(document.querySelector('[data-slot="skeleton"]')).toBeNull()
  })

  it('holds as many rows as the list had last time, up to twelve', () => {
    render(list(['Devbox', 'Laptop'])).unmount()
    const second = render(list(null))
    expect(rowCount()).toBe(2)
    second.unmount()
    render(list(Array.from({ length: 40 }, (_, index) => `Device ${index}`))).unmount()
    render(list(null))
    expect(rowCount()).toBe(12)
  })

  it('works without storage', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    const { rerender } = render(list(null))
    expect(rowCount()).toBe(3)
    rerender(list(['Devbox']))
    expect(rowCount()).toBe(1)
  })
})

describe('SettingsConditional', () => {
  it('mounts its settings only while they apply', () => {
    const watched = vi.fn()
    function Watcher(): React.JSX.Element {
      useEffect(() => {
        watched('start')
        return () => watched('stop')
      }, [])
      return <button type="button">Choose a language</button>
    }
    const view = (open: boolean) => (
      <SettingsConditional open={open}>
        <Watcher />
      </SettingsConditional>
    )
    const { rerender } = render(view(false))
    expect(watched).not.toHaveBeenCalled()
    rerender(view(true))
    expect(screen.getByRole('button', { name: 'Choose a language' })).toBeTruthy()
    rerender(view(false))
    expect(screen.queryByText('Choose a language')).toBeNull()
    expect(watched.mock.calls).toEqual([['start'], ['stop']])
  })
})
