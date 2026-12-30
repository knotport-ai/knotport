import { afterEach, describe, expect, it, vi } from 'vitest'
import type { UpdateStatus } from '../../../../../shared/updater/update-status-types'

const mocks = vi.hoisted(() => {
  const state: { updateStatus: UpdateStatus } = { updateStatus: { state: 'idle' } }
  return { loading: vi.fn(), info: vi.fn(), dismiss: vi.fn(), state }
})
vi.mock('sonner', () => ({
  toast: { loading: mocks.loading, info: mocks.info, dismiss: mocks.dismiss }
}))
vi.mock('../../../store/index', () => ({
  useAppStore: {
    getState: () => ({
      updateStatus: mocks.state.updateStatus,
      setUpdateStatus: (status: UpdateStatus) => {
        mocks.state.updateStatus = status
      },
      clearDismissedUpdateVersion: () => {}
    })
  }
}))

import { registerUpdaterStatusIpcBridge } from './updater-status-ipc-bridge'

/** Registers the bridge and returns the status push it listens to. */
function bridge(): (status: UpdateStatus) => void {
  let push: ((status: UpdateStatus) => void) | null = null
  vi.stubGlobal('window', {
    api: {
      updater: {
        getStatus: () => new Promise(() => {}),
        onStatus: (listener: (status: UpdateStatus) => void) => {
          push = listener
          return () => {}
        },
        onClearDismissal: () => () => {}
      }
    }
  })
  registerUpdaterStatusIpcBridge([])
  return (status) => push?.(status)
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
  mocks.state.updateStatus = { state: 'idle' }
})

describe('the installing notice', () => {
  it.each([
    ['a held quit', 'quit', undefined],
    ['a held restart', 'restart', 'Knotport will restart automatically.']
  ] as const)('shows while %s waits for the install', (_name, exitInstall, description) => {
    const push = bridge()
    push({ state: 'downloaded', version: '0.1.12' })
    push({ state: 'downloaded', version: '0.1.12', installing: true, exitInstall })
    push({ state: 'downloaded', version: '0.1.12', installing: true, exitInstall })
    expect(mocks.loading).toHaveBeenCalledOnce()
    expect(mocks.loading).toHaveBeenCalledWith('Installing Knotport 0.1.12…', {
      id: 'automatic-desktop-update',
      ...(description ? { description } : {})
    })
  })

  it('goes away when the install gives up and the update stays downloaded', () => {
    const push = bridge()
    push({ state: 'downloaded', version: '0.1.12', installing: true, exitInstall: 'quit' })
    push({ state: 'downloaded', version: '0.1.12' })
    expect(mocks.dismiss).toHaveBeenCalledExactlyOnceWith('automatic-desktop-update')
  })

  it('stays out of an install the user started from the update card', () => {
    const push = bridge()
    push({ state: 'downloaded', version: '0.1.12', installing: true })
    push({ state: 'downloaded', version: '0.1.12' })
    expect(mocks.loading).not.toHaveBeenCalled()
    expect(mocks.dismiss).not.toHaveBeenCalled()
  })

  it('says nothing about background checks, downloads and their retries', () => {
    const push = bridge()
    const version = '0.1.12'
    const background = { version, automaticDownload: true } as const
    push({ state: 'checking' })
    push({ state: 'available', changelog: null, ...background })
    push({ state: 'downloading', percent: 0, ...background })
    push({ state: 'downloading', percent: 60, ...background })
    push({ state: 'available', changelog: null, ...background })
    push({ state: 'downloading', percent: 0, ...background })
    push({ state: 'downloaded', ...background })
    expect(mocks.info).not.toHaveBeenCalled()
    expect(mocks.loading).not.toHaveBeenCalled()
    expect(mocks.dismiss).not.toHaveBeenCalled()
  })

  it('still announces an automatic install, which reopens Knotport', () => {
    const push = bridge()
    push({ state: 'downloaded', version: '0.1.12', installing: true, automaticDownload: true })
    expect(mocks.loading).toHaveBeenCalledWith('Installing Knotport 0.1.12…', {
      id: 'automatic-desktop-update',
      description: 'Knotport will restart automatically.'
    })
  })
})
