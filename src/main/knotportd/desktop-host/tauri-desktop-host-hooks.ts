// The desktop contract for the local Tauri window: Electron main's own IPC registration functions,
// run against knotportd's store and runtime (electron resolves to electron-compat/electron-shim).
import { setTrustedUIRendererWebContentsId } from '../../ipc/ui'
import { registerLazyRateLimitHandlers } from '../../ipc/lazy-rate-limits-handlers'
import { registerLazyCodexAccountHandlers } from '../../ipc/accounts/lazy-codex-accounts-handlers'
import { registerLazyClaudeAccountHandlers } from '../../ipc/accounts/lazy-claude-accounts-handlers'
import {
  DESKTOP_WINDOW_CONTENTS_ID,
  ensureDesktopIpcHost,
  installDesktopIpcHost
} from './desktop-ipc-host'
import { registerDesktopNativeBridge } from './desktop-native-bridge'
import {
  installKnotportdDesktopHostHooks,
  type KnotportdDesktopHostHooks
} from './desktop-host-hooks'
import { registerDesktopKnotportProfileChannels } from './knotportd-desktop-profiles'
import { registerTauriDesktopStoreChannels } from './tauri-desktop-channels'
import { registerKnotportdDesktopMobileChannels } from './knotportd-desktop-mobile'

const TAURI_DESKTOP_HOST_HOOKS: KnotportdDesktopHostHooks = {
  account(account, registerCleanup) {
    const host = ensureDesktopIpcHost()
    registerDesktopNativeBridge(host)
    // Handlers that only answer the app's own window accept the Tauri window as that window.
    setTrustedUIRendererWebContentsId(DESKTOP_WINDOW_CONTENTS_ID)
    const stopProfiles = registerDesktopKnotportProfileChannels(host, account)
    registerCleanup(() => {
      stopProfiles()
      installDesktopIpcHost(null)
    })
  },
  async runtime({ store, runtime }) {
    await registerTauriDesktopStoreChannels(ensureDesktopIpcHost(), store, runtime)
    // People, direct and group chat, delegations and shared-bot approvals, signed in as knotportd's account.
    const { installDesktopPeople } = await import('../../people/desktop-people')
    installDesktopPeople({
      listBots: () => store.getBots(),
      getRuntime: () => runtime,
      getSettings: () => store.getSettings()
    })
  },
  rpc(rpc, relay) {
    registerKnotportdDesktopMobileChannels(ensureDesktopIpcHost(), rpc, relay)
  },
  // Synchronous: channels must exist before RPC admits the window, which reads the list once.
  accounts({ claudeAccounts, codexAccounts, rateLimits }, runtime, store) {
    const getSettings = () => store.getSettings()
    registerLazyRateLimitHandlers(rateLimits, codexAccounts, getSettings)
    registerLazyCodexAccountHandlers(codexAccounts, getSettings)
    registerLazyClaudeAccountHandlers(claudeAccounts, (change, held) =>
      runtime.moveRunningClaudePanes(change, held)
    )
  }
}

installKnotportdDesktopHostHooks(TAURI_DESKTOP_HOST_HOOKS)
