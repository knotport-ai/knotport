import { describe, expect, it, vi } from 'vitest'
import { retireServersRemovedElsewhere } from './runtime-environment-removed-elsewhere'

describe('servers removed outside Settings', () => {
  it('retires each paired server whose session was dropped, once, and no other host', async () => {
    const retire = vi.fn()
    await retireServersRemovedElsewhere(
      ['runtime:mac-studio', 'ssh:build-box', 'local', 'runtime:mac-studio', 'runtime:mac-mini'],
      retire
    )
    expect(retire.mock.calls.map(([environmentId]) => environmentId)).toEqual([
      'mac-studio',
      'mac-mini'
    ])
  })

  it('keeps retiring the rest when one teardown fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const retired: string[] = []
    await retireServersRemovedElsewhere(['runtime:broken', 'runtime:fine'], (environmentId) => {
      if (environmentId === 'broken') {
        throw new Error('teardown failed')
      }
      retired.push(environmentId)
    })
    expect(retired).toEqual(['fine'])
    expect(warn).toHaveBeenCalledOnce()
    warn.mockRestore()
  })

  it('does nothing when no session was dropped', async () => {
    const retire = vi.fn()
    await retireServersRemovedElsewhere([], retire)
    expect(retire).not.toHaveBeenCalled()
  })
})
