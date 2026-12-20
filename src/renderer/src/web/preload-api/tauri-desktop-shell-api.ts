import { unreadMessageLabel } from '../../../../shared/notifications/unread-messages'
// window.api methods the Tauri desktop shell implements natively (src-tauri/src/native_shell.rs):
// opening URLs and files, Finder, file dialogs, notifications, the Dock badge, window commands and
// knotport:// links. A remote browser client never installs these.
import type { PreloadApi } from '../../../../preload/api-types'
import { isPlainMailto } from '../../../../shared/shell/opening/plain-mailto'
import { parseSkillShareId } from '../../../../shared/skills/sharing/skill-share-link'
import { isPluginInstallLinkArgument } from '../../../../shared/plugins/catalog/plugin-install-link'
import type { CliInstallStatus } from '../../../../shared/cli/cli-install-types'
import type { KeyboardLayoutSnapshot } from '../../../../shared/keybindings/keyboard-layout-snapshot'
import { callRuntimeResult } from '../runtime/client/web-runtime-calls'
import { readCachedThemePreference } from '../../app-shell/appearance/theme-preference-cache'
import { isTauriThisComputerHost, tauriNativeShell } from './tauri-native-shell'
import {
  channel,
  createTauriNotificationsApi,
  type ActivateWorktree,
  type FocusEditorTab,
  type FocusTerminal
} from './tauri-desktop-notifications'

const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'heic', 'svg']
const AUDIO_EXTENSIONS = ['mp3', 'm4a', 'wav', 'aiff', 'aif', 'caf', 'ogg', 'flac']

const firstPath = (paths: string[]): string | null => paths[0] ?? null
const pickOne = (options: Parameters<typeof tauriNativeShell.pickPaths>[0]) =>
  tauriNativeShell.pickPaths(options).then(firstPath, () => null)

function fileUriPath(uri: string): string | null {
  try {
    const url = new URL(uri)
    return url.protocol === 'file:' ? decodeURIComponent(url.pathname) : null
  } catch {
    return null
  }
}

function isWebUrl(url: string): boolean {
  try {
    const { protocol } = new URL(url)
    return protocol === 'http:' || protocol === 'https:'
  } catch {
    return false
  }
}

export function createTauriDesktopShellOverrides(): {
  cli: Partial<PreloadApi['cli']>
  shell: Partial<PreloadApi['shell']>
  repos: Partial<PreloadApi['repos']>
  notifications: Partial<PreloadApi['notifications']>
  app: Partial<PreloadApi['app']>
  ui: Partial<PreloadApi['ui']>
} {
  const activateWorktree = channel<ActivateWorktree>()
  const focusTerminal = channel<FocusTerminal>()
  const focusEditorTab = channel<FocusEditorTab>()
  const skillShares = channel<string>()
  const pluginLinks = channel<string>()
  const pendingSkillShares: string[] = []
  const pendingPluginLinks: string[] = []

  const routeDeepLinks = (urls: string[]): void => {
    for (const url of urls) {
      const shareId = parseSkillShareId(url)
      if (shareId) {
        pendingSkillShares.push(shareId)
        skillShares.emit(shareId)
      } else if (isPluginInstallLinkArgument(url)) {
        pendingPluginLinks.push(url)
        pluginLinks.emit(url)
      }
    }
  }
  tauriNativeShell.onDeepLinks(routeDeepLinks)
  void tauriNativeShell.takePendingDeepLinks().then(
    (urls) => routeDeepLinks(urls ?? []),
    () => undefined
  )

  // The native appearance follows the theme setting, as Electron's nativeTheme.themeSource does. Never the painted
  // class: pinning it would also pin prefers-color-scheme, so System would stay on whatever mode painted first.
  let appliedAppearance: string | null = null
  const syncAppearance = (): void => {
    const theme = readCachedThemePreference() ?? 'system'
    if (theme !== appliedAppearance) {
      appliedAppearance = theme
      void tauriNativeShell.setAppearance(theme).catch(() => undefined)
    }
  }
  if (typeof MutationObserver !== 'undefined') {
    new MutationObserver(syncAppearance).observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class']
    })
    syncAppearance()
  }

  const notifications = createTauriNotificationsApi({
    activateWorktree: activateWorktree.emit,
    focusTerminal: focusTerminal.emit,
    focusEditorTab: focusEditorTab.emit
  })

  return {
    // knotportd installs the `knotport` command for its own Tauri window (cli-install.ts).
    cli: {
      getInstallStatus: () => callRuntimeResult<CliInstallStatus>('cli.installStatus'),
      install: () => callRuntimeResult<CliInstallStatus>('cli.install', undefined, 120_000),
      remove: () => callRuntimeResult<CliInstallStatus>('cli.remove', undefined, 120_000)
    },
    shell: {
      openUrl: async (url) => {
        if (isWebUrl(url) || isPlainMailto(url)) {
          await tauriNativeShell.openUrl(url)
        }
      },
      openPath: async (path, ownerHostId) => {
        if (isTauriThisComputerHost(ownerHostId)) {
          await tauriNativeShell.openPath(path)
        }
      },
      openInFileManager: async (path, ownerHostId) => {
        if (!isTauriThisComputerHost(ownerHostId)) {
          return { ok: false, reason: 'remote-runtime-unsupported' }
        }
        return tauriNativeShell.revealInFinder(path).then(
          () => ({ ok: true }) as const,
          () => ({ ok: false, reason: 'launch-failed' }) as const
        )
      },
      openFilePath: (path, ownerHostId) =>
        isTauriThisComputerHost(ownerHostId)
          ? tauriNativeShell.openPath(path).then(
              () => true,
              () => false
            )
          : Promise.resolve(false),
      openFileUri: async (uri, ownerHostId) => {
        const path = fileUriPath(uri)
        if (!path || !isTauriThisComputerHost(ownerHostId)) {
          return 'failed'
        }
        return tauriNativeShell.openPath(path).then(
          () => 'opened' as const,
          () => 'failed' as const
        )
      },
      pickAttachment: () => pickOne({}),
      pickImage: () => pickOne({ extensions: IMAGE_EXTENSIONS }),
      pickAudio: () => pickOne({ extensions: AUDIO_EXTENSIONS }),
      pickDirectory: (args) =>
        pickOne({ directories: true, files: false, defaultPath: args?.defaultPath }),
      pickFileOrDirectory: (args) =>
        pickOne({ directories: true, files: true, defaultPath: args?.defaultPath })
    },
    repos: {
      pickFolder: () => pickOne({ directories: true, files: false }),
      pickFolders: () =>
        tauriNativeShell
          .pickPaths({ directories: true, files: false, multiple: true })
          .catch(() => []),
      pickDirectory: () => pickOne({ directories: true, files: false })
    },
    notifications,
    app: {
      onSidebarVibrancyChanged: (callback) => tauriNativeShell.onSidebarVibrancyChanged(callback),
      relaunch: () => tauriNativeShell.relaunch(),
      restart: () => tauriNativeShell.relaunch(),
      quit: () => tauriNativeShell.quit(),
      getKeyboardLayoutSnapshot: () =>
        tauriNativeShell
          .keyboardLayoutSnapshot()
          .then((snapshot) => (snapshot as KeyboardLayoutSnapshot | null) ?? null)
          .catch(() => null),
      setUnreadDockBadgeCount: async (count, dockEnabled = true) => {
        await tauriNativeShell
          .setDockBadge(dockEnabled ? unreadMessageLabel(count) || null : null)
          .catch(() => undefined)
      }
    },
    ui: {
      writeClipboardFile: async (args) => {
        const filePath = typeof args === 'string' ? args : args.filePath
        if (typeof args !== 'string' && args.connectionId) {
          return { ok: false, reason: 'remote-file' }
        }
        return tauriNativeShell.copyFilesToClipboard([filePath]).then(
          (ok) => (ok ? { ok: true } : { ok: false, reason: 'pasteboard-refused' }),
          () => ({ ok: false, reason: 'unsupported-platform' })
        )
      },
      minimize: () => void tauriNativeShell.minimizeWindow().catch(() => undefined),
      maximize: () => void tauriNativeShell.toggleMaximizeWindow().catch(() => undefined),
      isMaximized: () => tauriNativeShell.isWindowMaximized().catch(() => false),
      requestClose: () => void tauriNativeShell.closeWindow().catch(() => undefined),
      onActivateWorktree: activateWorktree.on,
      onFocusTerminal: focusTerminal.on,
      onFocusEditorTab: focusEditorTab.on,
      onOpenSkillShare: skillShares.on,
      consumePendingSkillShare: () => Promise.resolve(pendingSkillShares.shift() ?? null),
      onOpenPluginInstallLink: pluginLinks.on,
      consumePendingPluginInstallLink: () => Promise.resolve(pendingPluginLinks.shift() ?? null)
    }
  }
}
