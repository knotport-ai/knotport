import type { PreloadApi } from '../../../../../preload/api-types'
import type { UpdateStatus } from '../../../../../shared/updater/update-status-types'
import { translate } from '@/i18n/i18n'
import type { TauriTransport } from '../tauri-transport'
import { noopUnsubscribe } from '../web-storage'

export function createUpdaterApi(
  tauriTransport: TauriTransport | null = null
): NonNullable<Partial<PreloadApi>['updater']> {
  // Only desktop main can produce Linux install recovery; reject fake web results. Allocate each Error at the caller for its stack.
  const desktopOnlyMessage = 'Linux package install recovery is only available in the desktop app.'
  if (tauriTransport) {
    return {
      getVersion: () => tauriTransport.updater.getVersion(),
      getStatus: () => tauriTransport.updater.getStatus() as Promise<UpdateStatus>,
      check: (options) =>
        tauriTransport.updater.check(
          options ? (options as unknown as Record<string, unknown>) : undefined
        ),
      download: () => tauriTransport.updater.download(),
      quitAndInstall: () => tauriTransport.updater.quitAndInstall(),
      dismissNudge: () => Promise.resolve(),
      dismissAvailableUpdate: () => tauriTransport.updater.dismissAvailableUpdate(),
      snoozeRequiredUpdate: () => Promise.resolve(),
      getLinuxPackageInstallInstructions: () => Promise.reject(new Error(desktopOnlyMessage)),
      showLinuxPackage: () => Promise.reject(new Error(desktopOnlyMessage)),
      listBuilds: (channel) =>
        Promise.resolve({
          ok: false,
          channel,
          message: translate(
            'auto.components.settings.ReleaseChannelSection.tauriUnavailable',
            'Switching builds requires a signed Tauri release feed.'
          )
        }),
      onStatus: (callback) =>
        tauriTransport.events.listen<UpdateStatus>('updater:status', (status) => {
          if (status && typeof status === 'object' && 'state' in status) {
            callback(status)
          }
        }),
      onClearDismissal: (callback) =>
        tauriTransport.events.listen('updater:clearDismissal', () => callback())
    }
  }
  return {
    getVersion: () => Promise.resolve('web'),
    getStatus: () => Promise.resolve({ state: 'idle' } as never),
    check: () => Promise.resolve(),
    download: () => Promise.resolve(),
    quitAndInstall: () => Promise.resolve(),
    dismissNudge: () => Promise.resolve(),
    dismissAvailableUpdate: () => Promise.resolve(),
    snoozeRequiredUpdate: () => Promise.resolve(),
    getLinuxPackageInstallInstructions: () => Promise.reject(new Error(desktopOnlyMessage)),
    showLinuxPackage: () => Promise.reject(new Error(desktopOnlyMessage)),
    // Why: the web client cannot install a desktop build, so channel switching
    // reports unavailable rather than an empty list that looks like a fetch miss.
    listBuilds: (channel) =>
      Promise.resolve({
        ok: false,
        channel,
        message: translate(
          'auto.components.settings.ReleaseChannelSection.webUnavailable',
          'Switching builds is only available in the desktop app.'
        )
      }),
    onStatus: () => noopUnsubscribe,
    onClearDismissal: () => noopUnsubscribe
  }
}
