import { EventEmitter } from 'node:events'
import { describe, expect, it } from 'vitest'
import {
  installBrowserGuestIdleProtection,
  readBrowserGuestIdleProtection
} from './browser-guest-idle-protection'

function makeGuest(options: { guestCaptured: boolean; hostCaptured?: boolean }) {
  const events = new EventEmitter()
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal WebContents stub for idle-protection checks.
  return Object.assign(events, {
    id: 101,
    session: {},
    getURL: () => 'https://example.test',
    isLoading: () => false,
    isBeingCaptured: () => options.guestCaptured,
    hostWebContents:
      options.hostCaptured === undefined
        ? null
        : { isBeingCaptured: () => options.hostCaptured === true }
  }) as unknown as Electron.WebContents
}

describe('readBrowserGuestIdleProtection capture guard', () => {
  it('protects when the guest itself is captured and not inherited from the host window', () => {
    const guest = makeGuest({ guestCaptured: true, hostCaptured: false })
    const stop = installBrowserGuestIdleProtection(guest, () => {})
    try {
      expect(
        readBrowserGuestIdleProtection(
          guest,
          { webContentsId: 101, protection: 'discardable', reason: 'clean' },
          true
        )
      ).toMatchObject({ protection: 'protected', reason: 'capture' })
    } finally {
      stop()
    }
  })

  it('does not falsely protect a guest when capture is inherited from a hidden/headless host window', () => {
    const guest = makeGuest({ guestCaptured: true, hostCaptured: true })
    const stop = installBrowserGuestIdleProtection(guest, () => {})
    try {
      expect(
        readBrowserGuestIdleProtection(
          guest,
          { webContentsId: 101, protection: 'discardable', reason: 'clean' },
          true
        )
      ).toMatchObject({ protection: 'discardable', reason: 'clean' })
    } finally {
      stop()
    }
  })
})
