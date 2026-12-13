// Parity report, not a regression test: run `node config/scripts/tauri-parity/preload-coverage.mjs`.
// Lists the window.api channels knotportd serves the Tauri window, from the real registrations.
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { it, vi } from 'vitest'

const OUT = process.env.KNOTPORT_PARITY_CHANNELS_OUT

vi.mock('electron', () => import('./electron-compat/electron-shim'))

it.skipIf(!OUT)(
  'writes the channels knotportd serves the desktop window',
  async () => {
    const { ensureDesktopIpcHost } = await import('./desktop-ipc-host')
    const { registerDesktopNativeBridge } = await import('./desktop-native-bridge')
    const { registerDesktopKnotportProfileChannels } = await import('./knotportd-desktop-profiles')
    const { registerTauriDesktopStoreChannels } = await import('./tauri-desktop-channels')
    const { registerKnotportdDesktopMobileChannels } = await import('./knotportd-desktop-mobile')
    const { registerPeopleHandlers } = await import('../../ipc/people')
    const { registerChatHandlers } = await import('../../ipc/chat')
    const { registerSharedBotApprovalHandlers } = await import('../../ipc/shared-bot-approvals')

    const { setAppEnvironment } = await import('../../../shared/app-lifecycle/app-environment')
    const scratch = mkdtempSync(join(tmpdir(), 'knotport-desktop-channels-'))
    setAppEnvironment(new Proxy({ getPath: () => scratch }, {}) as never)

    const host = ensureDesktopIpcHost()
    const unused = {} as never
    const store = { getProfileStorageDirectory: () => scratch } as never
    const runtime = { getUsageRateLimits: () => ({}) } as never
    registerDesktopNativeBridge(host)
    registerDesktopKnotportProfileChannels(host, unused)
    await registerTauriDesktopStoreChannels(host, store, runtime)
    registerKnotportdDesktopMobileChannels(
      host,
      { setOnPairedDevicesChanged: () => undefined } as never,
      {}
    )
    const { registerLazyRateLimitHandlers } = await import('../../ipc/lazy-rate-limits-handlers')
    const { registerLazyCodexAccountHandlers } =
      await import('../../ipc/accounts/lazy-codex-accounts-handlers')
    const { registerLazyClaudeAccountHandlers } =
      await import('../../ipc/accounts/lazy-claude-accounts-handlers')
    const inertService = new Proxy({}, { get: () => () => undefined }) as never
    registerLazyRateLimitHandlers(inertService, inertService, () => ({}) as never)
    registerLazyCodexAccountHandlers(inertService)
    registerLazyClaudeAccountHandlers(inertService, async () => undefined as never)
    // installDesktopPeople registers exactly these three groups; its services are not started here.
    registerPeopleHandlers(unused)
    registerChatHandlers(unused)
    registerSharedBotApprovalHandlers({ registry: { subscribe: () => () => undefined } as never })
    writeFileSync(OUT!, JSON.stringify({ channels: host.channels() }, null, 1))
  },
  120_000
)
