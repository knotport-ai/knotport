import { afterEach, describe, expect, it, vi } from 'vitest'
import { importModuleSafely, importModuleWithRetry } from '@/app-shell/startup/dynamic-import-retry'
import type { TerminalTab } from '../../../../../shared/workspace-layout/terminal-tab-types'
import { stopLegacyRelayBridgedShellsForTab } from './legacy-relay-bridged-tab-close'
import type {
  TerminalTabRetirementPlan,
  TerminalTabRetirementState
} from './terminal-tab-retirement'

function makeTerminalTab(id: string, ptyId: string): TerminalTab {
  return {
    id,
    ptyId,
    worktreeId: 'wt1',
    title: id,
    customTitle: null,
    color: null,
    sortOrder: 0,
    createdAt: 0
  }
}

function makeRetirementState(tabs: TerminalTab[]): TerminalTabRetirementState {
  return {
    repos: [],
    worktreesByRepo: {},
    detectedWorktreesByRepo: {},
    folderWorkspaces: [],
    projectGroups: [],
    runtimeEnvironments: [],
    tabsByWorktree: { wt1: tabs },
    unifiedTabsByWorktree: {},
    ptyIdsByTabId: {},
    terminalLayoutsByTabId: {},
    lastKnownRelayPtyIdByTabId: {},
    deferredSshSessionIdsByTabId: {},
    pendingReconnectPtyIdByTabId: {}
  }
}

function makeRetirementPlan(tabId: string, ptyIds: string[]): TerminalTabRetirementPlan {
  return {
    tabId,
    worktreeId: 'wt1',
    ptyIds,
    localOrSshPtyIds: [],
    runtimeTerminals: [],
    cleanupOnlyPtyIds: [],
    sharedPtyIds: [],
    unroutablePtyIds: []
  }
}

describe('stopLegacyRelayBridgedShellsForTab dynamic import resilience', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('retries a transient dynamic import fetch failure and closes unshared bridged PTYs', async () => {
    const close = vi.fn(() => Promise.resolve())
    vi.stubGlobal('window', { api: { legacyRelayBridge: { close } } })

    let attempts = 0
    const loadBridgePanes = vi.fn(async () => {
      attempts += 1
      if (attempts === 1) {
        throw new TypeError(
          'Failed to fetch dynamically imported module: http://localhost:15243/@vite/lazy?id=legacy-relay-bridge-panes.ts'
        )
      }
      return {
        legacyRelayBridgedPanesListed: async () => undefined,
        legacyRelayBridgedPtyIdsForClosingTab: () => ['pty-close', 'pty-shared']
      }
    })

    await stopLegacyRelayBridgedShellsForTab(
      makeRetirementState([
        makeTerminalTab('tab-1', 'pty-close'),
        makeTerminalTab('tab-2', 'pty-shared')
      ]),
      'tab-1',
      makeRetirementPlan('tab-1', ['pty-close']),
      { loadBridgePanes, retry: { retries: 2, baseDelayMs: 0 } }
    )

    expect(loadBridgePanes).toHaveBeenCalledTimes(2)
    expect(close).toHaveBeenCalledTimes(1)
    expect(close).toHaveBeenCalledWith({ ptyId: 'pty-close' })
  })

  it('contains a persistent dynamic import fetch failure without an unhandled rejection', async () => {
    const close = vi.fn(() => Promise.resolve())
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    vi.stubGlobal('window', { api: { legacyRelayBridge: { close } } })

    const loadBridgePanes = vi.fn(() =>
      Promise.reject(
        new TypeError(
          'Failed to fetch dynamically imported module: http://localhost:15243/@vite/lazy?id=legacy-relay-bridge-panes.ts'
        )
      )
    )

    await expect(
      stopLegacyRelayBridgedShellsForTab(
        makeRetirementState([makeTerminalTab('tab-1', 'pty-close')]),
        'tab-1',
        makeRetirementPlan('tab-1', ['pty-close']),
        { loadBridgePanes, retry: { retries: 2, baseDelayMs: 0 } }
      )
    ).resolves.toBeUndefined()

    expect(loadBridgePanes).toHaveBeenCalledTimes(3)
    expect(close).not.toHaveBeenCalled()
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('does not retry non-import runtime errors in importModuleWithRetry and contains them in importModuleSafely', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const loader = vi.fn(() => Promise.reject(new RangeError('unexpected runtime error')))

    await expect(importModuleWithRetry(loader, { retries: 2, baseDelayMs: 0 })).rejects.toThrow(
      'unexpected runtime error'
    )
    expect(loader).toHaveBeenCalledTimes(1)

    loader.mockClear()
    await expect(
      importModuleSafely(loader, 'test-module', { retries: 2, baseDelayMs: 0 })
    ).resolves.toBeNull()
    expect(loader).toHaveBeenCalledTimes(1)
    expect(warn).toHaveBeenCalledTimes(1)
  })
})
