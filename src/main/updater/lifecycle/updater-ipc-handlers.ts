import { app, ipcMain } from 'electron'
import type { IpcMainInvokeEvent } from 'electron'
import type {
  ReleaseBuildListResult,
  UpdateCheckOptions,
  UpdateRestartImpact,
  UpdateRestartWait
} from '../../../shared/updater/update-status-types'
import { RELEASE_CHANNELS, type ReleaseChannel } from '../../../shared/updater/release-channel'
import { isTrustedUIRenderer, isTrustedUIRendererMainFrame } from '../../ipc/ui'
import { updaterErrorMessage } from './updater-coded-error'
import { updaterCodedMessage } from '../../../shared/updater/updater-failure-copy'
import { getLoadedUpdateStatus, loadUpdaterService } from '../updater-service-slot'
import { ensureAutoUpdaterConfigured } from './main-window-updater'
import { readUpdateRestartImpact } from '../../runtime/hosts/management/update-restart-impact'
import { UPSTREAM_SERVICES_ENABLED } from '../../../shared/upstream-services/upstream-services'

const UPDATER_IPC_CHANNELS = [
  'updater:getStatus',
  'updater:getVersion',
  'updater:check',
  'updater:download',
  'updater:quitAndInstall',
  'updater:restartNow',
  'updater:getRestartImpact',
  'updater:supportsBackgroundInstall',
  'updater:cancelPublicUpdateRestart',
  'updater:dismissNudge',
  'updater:dismissAvailableUpdate',
  'updater:snoozeRequiredUpdate',
  'updater:getLinuxPackageInstallInstructions',
  'updater:showLinuxPackage',
  'updater:listBuilds'
] as const

export function registerUpdaterHandlers(): void {
  for (const channel of UPDATER_IPC_CHANNELS) {
    ipcMain.removeHandler(channel)
  }

  ipcMain.handle('updater:getStatus', () => getLoadedUpdateStatus())
  ipcMain.handle('updater:getVersion', () => app.getVersion())
  ipcMain.handle('updater:check', async (event, options?: UpdateCheckOptions) => {
    assertPublicUpdateSender(event)
    await ensureAutoUpdaterConfigured()
    return (await loadUpdaterService()).checkForUpdatesFromMenu(options)
  })
  ipcMain.handle('updater:download', async (event) => {
    assertPublicUpdateSender(event)
    const updater = await loadUpdaterService()
    updater.downloadUpdate()
  })
  ipcMain.handle('updater:quitAndInstall', async (event) => {
    assertPublicUpdateSender(event)
    const updater = await loadUpdaterService()
    updater.quitAndInstall()
  })
  ipcMain.handle('updater:restartNow', async (event, wait?: UpdateRestartWait) => {
    assertPublicUpdateSender(event)
    const updater = await loadUpdaterService()
    updater.restartNow(wait)
  })
  // Counts only: the restart card names no chat or host.
  ipcMain.handle('updater:getRestartImpact', (event): UpdateRestartImpact => {
    assertPublicUpdateSender(event)
    const { chats, terminalPtyIds, plainSshTerminals } = readUpdateRestartImpact()
    return {
      chats: chats.length,
      terminals: terminalPtyIds.length + (plainSshTerminals?.length ?? 0)
    }
  })
  ipcMain.handle('updater:supportsBackgroundInstall', async (event) => {
    assertPublicUpdateSender(event)
    await ensureAutoUpdaterConfigured()
    return (await loadUpdaterService()).supportsBackgroundInstall()
  })
  ipcMain.handle('updater:cancelPublicUpdateRestart', async (event) => {
    assertPublicUpdateSender(event)
    const updater = await loadUpdaterService()
    updater.cancelPublicUpdateRestart()
  })
  ipcMain.handle('updater:dismissNudge', async () => (await loadUpdaterService()).dismissNudge())
  ipcMain.handle('updater:dismissAvailableUpdate', async () =>
    (await loadUpdaterService()).dismissAvailableUpdate()
  )
  ipcMain.handle('updater:snoozeRequiredUpdate', async (event) => {
    assertTrustedUpdaterRecoverySender(event)
    return (await loadUpdaterService()).snoozeRequiredUpdate()
  })
  // Package paths/native reveal belong only to the current trusted main renderer; refuse guests, popouts and stale/utility windows.
  ipcMain.handle('updater:getLinuxPackageInstallInstructions', async (event) => {
    assertTrustedUpdaterRecoverySender(event)
    return (await loadUpdaterService()).getLinuxPackageInstallInstructions()
  })
  ipcMain.handle('updater:showLinuxPackage', async (event) => {
    assertTrustedUpdaterRecoverySender(event)
    return (await loadUpdaterService()).showLinuxPackage()
  })
  ipcMain.handle(
    'updater:listBuilds',
    async (
      _event,
      channel: ReleaseChannel,
      options?: { force?: boolean }
    ): Promise<ReleaseBuildListResult> => {
      if (!RELEASE_CHANNELS.includes(channel)) {
        return { ok: false, channel, ...updaterCodedMessage('unknownReleaseChannel', { channel }) }
      }
      try {
        return {
          ok: true,
          channel,
          builds: await (
            await loadUpdaterService()
          ).listAvailableReleaseBuilds(channel, { force: options?.force === true })
        }
      } catch (error) {
        // Return expected network/rate-limit failures as data for the build picker.
        return { ok: false, channel, ...updaterErrorMessage(error) }
      }
    }
  )
}

function assertPublicUpdateSender(event: IpcMainInvokeEvent): void {
  if (!UPSTREAM_SERVICES_ENABLED && !isTrustedUIRendererMainFrame(event)) {
    throw new Error('Unauthorized public updater sender')
  }
}

function assertTrustedUpdaterRecoverySender(event: IpcMainInvokeEvent): void {
  if (!isTrustedUIRenderer(event.sender)) {
    throw new Error('Unauthorized updater package recovery sender')
  }
}
