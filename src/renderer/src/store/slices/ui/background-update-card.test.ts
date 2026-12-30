import { beforeEach, describe, expect, it } from 'vitest'
import type { UpdateStatus } from '../../../../../shared/updater/update-status-types'
import { isUpdateCardVisible } from '../../../components/maintenance/update-card/update-card-visibility'
import { createUIStore } from './ui-slice-test-harness'

const version = '0.1.13'
const background = { version, automaticDownload: true } as const
const AVAILABLE: UpdateStatus = { state: 'available', changelog: null, ...background }
const DOWNLOADING: UpdateStatus = { state: 'downloading', percent: 0, ...background }
const READY: UpdateStatus = { state: 'downloaded', ...background }
const DAMAGED: UpdateStatus = {
  state: 'error',
  message: 'sha512 checksum mismatch',
  failurePhase: 'download',
  ...background
}

let store: ReturnType<typeof createUIStore>

beforeEach(() => {
  store = createUIStore()
})

/** Whether the card is on screen after each status. */
function shown(...statuses: UpdateStatus[]): boolean[] {
  return statuses.map((status) => {
    store.getState().setUpdateStatus(status)
    const state = store.getState()
    return isUpdateCardVisible({
      status,
      dismissedVersion: state.dismissedUpdateVersion,
      cachedVersion: version,
      updateUserInitiatedCycle: state.updateUserInitiatedCycle,
      collapsed: state.updateCardCollapsed
    })
  })
}

describe('the update card', () => {
  it('stays away from background checks, downloads, retries and failures', () => {
    const statuses = [
      { state: 'checking' } as const,
      AVAILABLE,
      DOWNLOADING,
      AVAILABLE,
      DOWNLOADING,
      READY
    ]
    expect(shown(...statuses)).toEqual(statuses.map(() => false))
    expect(shown({ state: 'checking' }, AVAILABLE, DOWNLOADING, DAMAGED)).not.toContain(true)
  })

  it('opens from the rail once the update is ready', () => {
    shown(AVAILABLE, DOWNLOADING, READY)
    store.getState().setUpdateCardCollapsed(false)
    expect(shown(READY)).toEqual([true])
  })

  it('answers someone who checked, through the download that follows', () => {
    const checking = { state: 'checking', userInitiated: true } as const
    expect(shown(checking, AVAILABLE, DOWNLOADING, READY)).toEqual([true, true, true, true])
    expect(shown(checking, AVAILABLE, DOWNLOADING, DAMAGED)).toEqual([true, true, true, true])
  })

  it('stays minimized when a minimized download has to try again later', () => {
    shown({ state: 'checking', userInitiated: true }, AVAILABLE, DOWNLOADING)
    store.getState().setUpdateCardCollapsed(true)
    expect(shown(AVAILABLE, DOWNLOADING, READY)).toEqual([false, false, false])
  })

  it('still shows an update someone asked to install, and its failure', () => {
    expect(
      shown(
        { state: 'available', version, changelog: null },
        { state: 'downloading', version, percent: 0 },
        { state: 'downloaded', version, restartWhenIdle: true },
        { state: 'error', version, message: 'offline', retryAction: 'install' }
      )
    ).toEqual([true, true, true, true])
  })
})
