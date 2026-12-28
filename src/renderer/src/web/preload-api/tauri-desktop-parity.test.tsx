// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  isRemoteWebClientLocation,
  isWebClientLocation
} from '@/app-shell/platform/web-client-location'
import { createUpdaterApi } from './app/web-updater-api'
import { createWebUiApi } from './preferences/web-ui-api'
import {
  readWebClipboardPasteContent,
  readWebClipboardText
} from './clipboard/web-clipboard-paste-content'
import { clipboardHasImage } from './clipboard/web-clipboard-api'
import { createTauriTransport } from './tauri-transport'
import {
  AgentCliUpdateList,
  type AgentCliUpdateGroup
} from '@/components/status-bar/updates/AgentCliUpdateList'

function clearTauriGlobals(): void {
  Reflect.deleteProperty(window, '__KNOTPORT_WEB_CLIENT__')
  Reflect.deleteProperty(window, '__KNOTPORT_TAURI__')
  Reflect.deleteProperty(window, '__KNOTPORT_TAURI_TRANSPORT__')
  Reflect.deleteProperty(window, '__TAURI__')
}

function installMockTauriWindow(
  invokeImpl: (cmd: string, args?: Record<string, unknown>) => unknown
) {
  const listeners = new Map<string, Set<(event: { payload: unknown }) => void>>()
  const invoke = vi.fn(async (cmd: string, args?: Record<string, unknown>) => invokeImpl(cmd, args))
  const listen = vi.fn(
    async (eventName: string, handler: (event: { payload: unknown }) => void) => {
      let set = listeners.get(eventName)
      if (!set) {
        set = new Set()
        listeners.set(eventName, set)
      }
      set.add(handler)
      return () => {
        set?.delete(handler)
      }
    }
  )

  Reflect.set(window, '__KNOTPORT_WEB_CLIENT__', true)
  Reflect.set(window, '__KNOTPORT_TAURI__', {
    version: '2',
    shell: 'tauri-v2',
    browserBackend: 'external-chromium',
    localRuntime: { mode: 'local-desktop', hostName: 'Local Mac', enabled: true }
  })
  Reflect.set(window, '__TAURI__', {
    core: { invoke, Channel: class {} },
    event: { listen }
  })

  const transport = createTauriTransport(window)!
  Reflect.set(window, '__KNOTPORT_TAURI_TRANSPORT__', transport)

  const emit = (eventName: string, payload: unknown): void => {
    for (const fn of listeners.get(eventName) ?? []) {
      fn({ payload })
    }
  }

  return { transport, invoke, listen, emit }
}

describe('Tauri desktop preload & UI parity', () => {
  afterEach(() => {
    cleanup()
    clearTauriGlobals()
    vi.restoreAllMocks()
  })

  it('distinguishes Tauri local desktop from remote web browser clients', () => {
    Reflect.set(window, '__KNOTPORT_WEB_CLIENT__', true)
    expect(isWebClientLocation()).toBe(true)
    expect(isRemoteWebClientLocation()).toBe(true)

    Reflect.set(window, '__KNOTPORT_TAURI__', {
      version: '2',
      shell: 'tauri-v2',
      browserBackend: 'external-chromium'
    })
    expect(isWebClientLocation()).toBe(true)
    expect(isRemoteWebClientLocation()).toBe(false)
  })

  it('bridges updater status, version, check, and download through Tauri transport', async () => {
    const { transport, invoke, emit } = installMockTauriWindow((cmd) => {
      if (cmd === 'updater_get_version') {
        return '1.4.214'
      }
      if (cmd === 'updater_get_status') {
        return { state: 'idle' }
      }
      return undefined
    })
    const updater = createUpdaterApi(transport)

    expect(await updater.getVersion()).toBe('1.4.214')
    expect(await updater.getStatus()).toEqual({ state: 'idle' })

    const statuses: unknown[] = []
    const unsub = updater.onStatus((status) => statuses.push(status))
    await Promise.resolve()
    emit('updater:status', { state: 'checking', userInitiated: true })
    emit('updater:status', { state: 'not-available', userInitiated: true })
    expect(statuses).toEqual([
      { state: 'checking', userInitiated: true },
      { state: 'not-available', userInitiated: true }
    ])

    await updater.check({ ignoreUpdateDelay: true })
    await updater.download()
    await updater.dismissAvailableUpdate()
    expect(invoke).toHaveBeenCalledWith('updater_check', {
      options: { ignoreUpdateDelay: true }
    })
    expect(invoke).toHaveBeenCalledWith('updater_download')
    expect(invoke).toHaveBeenCalledWith('updater_dismiss_available_update')
    unsub()
  })

  it('bridges native macOS clipboard and app menu paste/selection events in Tauri', async () => {
    const { transport, invoke, emit } = installMockTauriWindow((cmd) => {
      if (cmd === 'clipboard_read_text') {
        return 'hello from pasteboard'
      }
      if (cmd === 'clipboard_has_image') {
        return true
      }
      if (cmd === 'clipboard_read_paste_snapshot') {
        return { text: '', filePaths: ['/tmp/shot.png'], hasImage: true }
      }
      return undefined
    })
    const ui = createWebUiApi(transport)

    expect(await readWebClipboardText()).toBe('hello from pasteboard')
    expect(await clipboardHasImage()).toBe(true)
    expect(await readWebClipboardPasteContent({ imageProbe: 'always' })).toEqual({
      text: '',
      filePaths: ['/tmp/shot.png'],
      linkHtml: '',
      hasImage: true
    })

    const pasteCalls: number[] = []
    const selectionActions: string[] = []
    const settingsCalls: number[] = []
    const unsubPaste = ui.onAppMenuPaste(() => pasteCalls.push(1))
    const unsubSelection = ui.onAppMenuSelectionAction((action) => selectionActions.push(action))
    const unsubSettings = ui.onOpenSettings(() => settingsCalls.push(1))

    await Promise.resolve()
    emit('ui:appMenuPaste', undefined)
    emit('ui:appMenuSelectionAction', 'copy')
    emit('ui:menuAction', { id: 'menu.settings' })
    emit('ui:menuAction', { id: 'menu.checkForUpdates' })

    expect(pasteCalls).toEqual([1])
    expect(selectionActions).toEqual(['copy'])
    expect(settingsCalls).toEqual([1])
    expect(invoke).toHaveBeenCalledWith('updater_check', { options: null })

    ui.performNativePaste({ mode: 'paste' })
    ui.performNativeSelectionAction('select-all')
    await Promise.resolve()
    expect(invoke).toHaveBeenCalledWith('window_perform_native_edit_action', { action: 'paste' })
    expect(invoke).toHaveBeenCalledWith('window_perform_native_edit_action', {
      action: 'select-all'
    })

    unsubPaste()
    unsubSelection()
    unsubSettings()
  })

  it('writes the words of a formatted copy through the native clipboard, which takes no HTML', async () => {
    const { transport, invoke } = installMockTauriWindow(() => undefined)
    const ui = createWebUiApi(transport)
    await ui.writeClipboardRichText({ text: '1. One', html: '<ol><li>One</li></ol>' })
    expect(invoke.mock.calls.filter(([cmd]) => cmd.startsWith('clipboard_'))).toEqual([
      ['clipboard_write_text', { text: '1. One' }]
    ])
  })

  it('renders Update all for multiple runnable CLIs and wraps manual commands without break-all', () => {
    const groups: AgentCliUpdateGroup[] = [
      {
        hostKey: '',
        label: null,
        rows: [
          {
            hostKey: '',
            agent: 'claude',
            update: {
              agent: 'claude',
              installedVersion: '2.1.332',
              latestVersion: '2.1.341',
              command: 'brew upgrade --cask claude-code',
              runnable: false
            },
            run: null
          },
          {
            hostKey: '',
            agent: 'codex',
            update: {
              agent: 'codex',
              installedVersion: '0.175.0',
              latestVersion: '0.176.0',
              command: 'codex update',
              runnable: true
            },
            run: null
          },
          {
            hostKey: '',
            agent: 'opencode',
            update: {
              agent: 'opencode',
              installedVersion: '2.5.0',
              latestVersion: '2.5.1',
              command: 'opencode upgrade',
              runnable: true
            },
            run: null
          }
        ]
      }
    ]

    render(<AgentCliUpdateList groups={groups} onUpdate={vi.fn()} onUpdateAll={vi.fn()} />)

    expect(screen.getByRole('button', { name: 'Update all' })).toBeTruthy()
    const codeEl = screen.getByText('brew upgrade --cask claude-code')
    expect(codeEl.tagName).toBe('CODE')
    expect(codeEl.className).not.toContain('break-all')
    expect(codeEl.className).toContain('break-words')
  })
})
