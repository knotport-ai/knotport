import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  attachExtensions: vi.fn(),
  profileIdForPartition: vi.fn<(partition: string) => string | null>(),
  observeDeferred: vi.fn(),
  notifyActionsChanged: vi.fn(),
  whenExtensionsStartFor: vi.fn<(profileId: string) => Promise<void> | null>(() => null),
  getAttachedProfileId: vi.fn<(partition: string) => string | null>(() => null),
  supportEnabled: true
}))

vi.mock('electron', () => ({
  app: { getPath: () => tmpdir() },
  session: { fromPartition: vi.fn(() => ({})) }
}))

vi.mock('../../sessions/profiles/browser-session-registry', () => ({
  browserSessionRegistry: {
    attachExtensions: mocks.attachExtensions,
    profileIdForPartition: mocks.profileIdForPartition
  }
}))

vi.mock('../../routing/local-host-partitions/local-ssh-browser-partitions', () => ({
  isLocalSshBrowserPartition: () => false
}))

vi.mock('../../routing/sessions/browser-route-session-runtime', () => ({
  browserRouteSessionRegistry: { isAllowedPartition: () => false }
}))

vi.mock('./browser-extension-route-sessions', () => ({
  linkBrowserExtensionsToRouteSession: () => null
}))

vi.mock('./browser-extension-page-start', () => ({
  whenBrowserExtensionsStartFor: mocks.whenExtensionsStartFor
}))

vi.mock('./browser-extension-session-loader', () => ({
  getAttachedBrowserExtensionProfileId: mocks.getAttachedProfileId
}))

vi.mock('../browser-extension-support', () => ({
  isBrowserExtensionSupportEnabled: () => mocks.supportEnabled
}))

vi.mock('../browser-extension-startup', () => ({
  observeDeferredBrowserExtensionContents: mocks.observeDeferred
}))

vi.mock('../actions/browser-extension-action-registry', () => ({
  notifyBrowserExtensionActionsChanged: mocks.notifyActionsChanged
}))

import {
  scheduleDeferredBrowserExtensionAttach,
  shouldDeferBrowserExtensionsForInitialUrl,
  whenBrowserPartitionReadyForPage
} from './browser-extension-page-readiness'
import {
  getCachedBrowserExtensionEnabledIds,
  loadBrowserSessionMeta
} from '../../sessions/profiles/browser-session-meta-store'
import { KNOTPORT_BROWSER_BLANK_URL } from '../../../../shared/browser/browser-blank-page'

// Item 154: opening local file:// previews and blank browser panes must not block on extension startup or leak guest listeners.
describe('browser extension page open readiness perf contract', () => {
  afterEach(() => {
    vi.clearAllMocks()
    mocks.supportEnabled = true
    mocks.getAttachedProfileId.mockReturnValue(null)
    mocks.whenExtensionsStartFor.mockReturnValue(null)
    mocks.profileIdForPartition.mockReturnValue('default')
  })

  it('defers extension attach for file:// and blank URLs without awaiting startup', async () => {
    const neverSettled = new Promise<void>(() => {})
    mocks.profileIdForPartition.mockReturnValue('default')
    mocks.whenExtensionsStartFor.mockReturnValue(neverSettled)

    expect(shouldDeferBrowserExtensionsForInitialUrl('file:///Users/test/report.html')).toBe(true)
    expect(shouldDeferBrowserExtensionsForInitialUrl('about:blank')).toBe(true)
    expect(shouldDeferBrowserExtensionsForInitialUrl(KNOTPORT_BROWSER_BLANK_URL)).toBe(true)
    expect(shouldDeferBrowserExtensionsForInitialUrl('https://example.com')).toBe(false)

    await whenBrowserPartitionReadyForPage(
      'persist:knotport-browser',
      'file:///Users/test/report.html'
    )
    expect(mocks.attachExtensions).toHaveBeenCalledTimes(0)
  })

  it('still starts extensions immediately for web URLs', async () => {
    mocks.profileIdForPartition.mockReturnValue('default')
    mocks.whenExtensionsStartFor.mockReturnValue(Promise.resolve())

    await whenBrowserPartitionReadyForPage('persist:knotport-browser', 'https://example.com')
    expect(mocks.attachExtensions).toHaveBeenCalledTimes(1)
    expect(mocks.attachExtensions).toHaveBeenCalledWith('default')
  })

  it('attaches deferred extensions once after first main-frame load and leaves zero leaked listeners', () => {
    const emitter = new EventEmitter()
    let destroyed = false
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: deferred attach uses only EventEmitter and isDestroyed.
    const guest = Object.assign(emitter, {
      isDestroyed: () => destroyed
    }) as unknown as Electron.WebContents

    scheduleDeferredBrowserExtensionAttach(guest, 'default')
    expect(emitter.listenerCount('did-finish-load')).toBe(1)
    expect(emitter.listenerCount('did-fail-load')).toBe(1)
    expect(emitter.listenerCount('did-start-navigation')).toBe(1)
    expect(emitter.listenerCount('destroyed')).toBe(1)

    // Subframe failure must not trigger early attach.
    emitter.emit('did-fail-load', {}, -105, 'ERR_NAME_NOT_RESOLVED', 'https://sub.test', false)
    expect(mocks.attachExtensions).toHaveBeenCalledTimes(0)

    emitter.emit('did-finish-load')
    expect(mocks.attachExtensions).toHaveBeenCalledTimes(1)
    expect(mocks.observeDeferred).toHaveBeenCalledTimes(1)
    expect(mocks.notifyActionsChanged).toHaveBeenCalledTimes(1)
    expect(emitter.listenerCount('did-finish-load')).toBe(0)
    expect(emitter.listenerCount('did-fail-load')).toBe(0)
    expect(emitter.listenerCount('did-start-navigation')).toBe(0)
    expect(emitter.listenerCount('destroyed')).toBe(0)

    // Destroying a second guest before load completes must attach nothing and clean all listeners.
    const secondEmitter = new EventEmitter()
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: deferred attach uses only EventEmitter and isDestroyed.
    const secondGuest = Object.assign(secondEmitter, {
      isDestroyed: () => destroyed
    }) as unknown as Electron.WebContents

    scheduleDeferredBrowserExtensionAttach(secondGuest, 'default')
    destroyed = true
    secondEmitter.emit('destroyed')
    expect(mocks.attachExtensions).toHaveBeenCalledTimes(1)
    expect(secondEmitter.listenerCount('did-finish-load')).toBe(0)
    expect(secondEmitter.listenerCount('did-fail-load')).toBe(0)
    expect(secondEmitter.listenerCount('did-start-navigation')).toBe(0)
    expect(secondEmitter.listenerCount('destroyed')).toBe(0)
  })

  it('caches missing browser-session-meta.json ENOENT as empty enablement to avoid repeat sync reads', () => {
    const dir = mkdtempSync(join(tmpdir(), 'knotport-session-meta-perf-'))
    try {
      const missingPath = join(dir, 'browser-session-meta.json')
      expect(getCachedBrowserExtensionEnabledIds(missingPath, 'default')).toBeNull()
      loadBrowserSessionMeta(() => missingPath, 'persist:knotport-browser')
      expect(getCachedBrowserExtensionEnabledIds(missingPath, 'default')).toEqual([])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
