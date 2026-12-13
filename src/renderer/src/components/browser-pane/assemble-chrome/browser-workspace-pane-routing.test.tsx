// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LOCAL_STREAM_REMOTE_ENVIRONMENT_ID } from '../../../../../shared/browser/browser-backend-mode'
import type {
  BrowserPage,
  BrowserWorkspace
} from '../../../../../shared/browser/workspaces/browser-workspace-types'
import {
  isExternalChromiumBrowserMode,
  isTauriBrowserRuntime,
  resolveBrowserPaneRuntimeEnvironmentId
} from './browser-pane-backend-mode'

const mocks = vi.hoisted(() => {
  const state: {
    runtimeEnvironmentId: string | null
    browserPages: BrowserPage[]
    replacePersistentWebview: ReturnType<typeof vi.fn<(...args: unknown[]) => void>>
  } = {
    runtimeEnvironmentId: null,
    browserPages: [],
    replacePersistentWebview: vi.fn<(...args: unknown[]) => void>()
  }
  return state
})

vi.mock('@/store/index', () => ({
  useAppStore: (selector: (state: Record<string, unknown>) => unknown) =>
    selector({
      browserPagesByWorkspace: { 'ws-1': mocks.browserPages },
      remoteBrowserPageHandlesByPageId: {},
      updateBrowserPageState: vi.fn(),
      setBrowserPageUrl: vi.fn(),
      settings: {}
    })
}))
vi.mock('@/lib/workspace/ownership/worktree-runtime-owner', () => ({
  runtimeEnvironmentIdOrLocalUnlessTwin: () => mocks.runtimeEnvironmentId
}))
vi.mock('../host-guest/browser-webview-disposal', () => ({
  replacePersistentWebview: (...args: unknown[]) => mocks.replacePersistentWebview(...args)
}))
vi.mock('../host-guest/retention/browser-automation-visibility', () => ({
  useBrowserAutomationVisiblePageIds: () => new Set<string>()
}))
vi.mock('@/runtime/browser/ownership/browser-mobile-driver-state', () => ({
  useBrowserDriverForPage: () => ({ kind: 'idle' }),
  useBrowserMobileDrivenPageIds: () => new Set<string>()
}))
vi.mock('@/runtime/browser/ownership/browser-remote-viewer-state', () => ({
  useBrowserRemotelyViewedPageIds: () => new Set<string>()
}))
vi.mock('@/components/contextual-tours/use-contextual-tour', () => ({
  useContextualTour: () => {}
}))
vi.mock('./profile-routing/managed-browser-profile-hold', () => ({
  ManagedBrowserProfileHold: () => <div data-testid="managed-profile-hold" />,
  useManagedBrowserProfileStatus: () => null
}))
vi.mock('../host-guest/retention/browser-page-mount-admission', () => ({
  useBrowserPageMountAdmissions: () => ['1']
}))
vi.mock('./profile-routing/ssh-routed-browser-page-gate', () => ({
  SshRoutedBrowserPageGate: ({
    children
  }: {
    children: (partition: string | null) => React.ReactNode
  }) => <>{children(null)}</>
}))
vi.mock('./DeferredBrowserContent', () => ({
  DeferredBrowserContent: ({ children }: { children: React.ReactNode }) => <>{children}</>
}))
vi.mock('./feedback/BrowserMobileDriverOverlay', () => ({
  BrowserMobileDriverOverlay: () => null
}))
vi.mock('../stream-remote/remote-browser-page-pane', () => ({
  RemoteBrowserPagePane: ({
    runtimeEnvironmentId,
    browserTab
  }: {
    runtimeEnvironmentId: string
    browserTab: BrowserPage
  }) => (
    <div
      data-testid="mock-remote-browser-page-pane"
      data-runtime-env-id={runtimeEnvironmentId}
      data-page-id={browserTab.id}
    />
  )
}))
vi.mock('./browser-page-pane', () => ({
  BrowserPagePane: ({ browserTab }: { browserTab: BrowserPage }) => (
    <div data-testid="mock-electron-webview-page-pane" data-page-id={browserTab.id} />
  )
}))

import BrowserPane from './browser-workspace-pane'

const SAMPLE_WORKSPACE: BrowserWorkspace = {
  id: 'ws-1',
  worktreeId: 'wt-1',
  activePageId: 'page-1',
  sessionProfileId: 'default',
  url: 'https://example.com',
  title: 'Example',
  loading: false,
  faviconUrl: null,
  canGoBack: false,
  canGoForward: false,
  loadError: null,
  createdAt: 1
}

const SAMPLE_PAGE: BrowserPage = {
  id: 'page-1',
  workspaceId: 'ws-1',
  worktreeId: 'wt-1',
  url: 'https://example.com',
  title: 'Example',
  loading: false,
  faviconUrl: null,
  canGoBack: false,
  canGoForward: false,
  loadError: null,
  createdAt: 1
}

describe('BrowserPane backend routing (Electron <webview> vs Tauri / external-chromium stream-remote)', () => {
  beforeEach(() => {
    mocks.runtimeEnvironmentId = null
    mocks.browserPages = [SAMPLE_PAGE]
    mocks.replacePersistentWebview.mockClear()
    Reflect.deleteProperty(window, '__KNOTPORT_TAURI__')
    Reflect.deleteProperty(window, '__KNOTPORT_BROWSER_BACKEND__')
    Reflect.set(window, 'api', {
      platform: {
        get: () => ({
          platform: 'darwin',
          osRelease: '',
          arch: 'arm64',
          shell: '/bin/zsh',
          displayServer: null,
          windowMaterial: 'off',
          browserBackend: 'external-chromium'
        })
      }
    })
  })

  afterEach(() => {
    cleanup()
    Reflect.deleteProperty(window, '__KNOTPORT_TAURI__')
    Reflect.deleteProperty(window, '__KNOTPORT_BROWSER_BACKEND__')
  })

  it('keeps the Electron webview even when an external backend is advertised', () => {
    expect(isTauriBrowserRuntime()).toBe(false)
    expect(isExternalChromiumBrowserMode()).toBe(false)
    expect(resolveBrowserPaneRuntimeEnvironmentId(null)).toBeNull()

    render(<BrowserPane browserTab={SAMPLE_WORKSPACE} isActive={true} />)
    expect(screen.getByTestId('mock-electron-webview-page-pane')).toBeTruthy()
    expect(screen.queryByTestId('mock-remote-browser-page-pane')).toBeNull()
  })

  it('routes to RemoteBrowserPagePane when window.__KNOTPORT_TAURI__ is truthy', () => {
    Reflect.set(window, '__KNOTPORT_TAURI__', { version: '2' })
    expect(isTauriBrowserRuntime()).toBe(true)
    expect(isExternalChromiumBrowserMode()).toBe(true)
    expect(resolveBrowserPaneRuntimeEnvironmentId(null)).toBe(LOCAL_STREAM_REMOTE_ENVIRONMENT_ID)

    render(<BrowserPane browserTab={SAMPLE_WORKSPACE} isActive={true} />)
    const remotePane = screen.getByTestId('mock-remote-browser-page-pane')
    expect(remotePane.getAttribute('data-runtime-env-id')).toBe(LOCAL_STREAM_REMOTE_ENVIRONMENT_ID)
    expect(screen.queryByTestId('mock-electron-webview-page-pane')).toBeNull()
    expect(mocks.replacePersistentWebview).not.toHaveBeenCalled()
  })

  it('preserves an explicit remote runtime environment id over local external-chromium fallback', () => {
    Reflect.set(window, '__KNOTPORT_TAURI__', true)
    mocks.runtimeEnvironmentId = 'remote-env-42'

    render(<BrowserPane browserTab={SAMPLE_WORKSPACE} isActive={true} />)
    const remotePane = screen.getByTestId('mock-remote-browser-page-pane')
    expect(remotePane.getAttribute('data-runtime-env-id')).toBe('remote-env-42')
  })
})
