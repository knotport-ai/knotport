import { once } from 'node:events'
import { homedir } from 'node:os'
import { app, ipcMain, shell } from 'electron'
import { quitProcess } from '../startup/quit/process-quit-request'
import type { IpcHandleRegistrar } from './lazy-ipc-handle-group'
import { spawnDetachedWithoutInheritance } from '@knotport/process-host/isolated-detached-spawn'
import {
  KNOTPORT_UNINSTALL_STEPS,
  type KnotportUninstallFinishAction,
  type KnotportUninstallPlan,
  type KnotportUninstallRunStepArgs
} from '../../shared/uninstall/knotport-uninstall-types'
import { getClaudeAgentViewService } from '../claude/agent-view/agent-view-service'
import type { Store } from '../persistence/loading-store/store'
import { getLinuxRootPackageType } from '../updater/linux-package/linux-update-package-type'
import {
  findWindowsUninstaller,
  resolveKnotportInstallIdentity
} from '../uninstall/knotport-install-identity'
import {
  buildKnotportUninstallPlan,
  runKnotportUninstallStep,
  type KnotportUninstallHost
} from '../uninstall/knotport-uninstall-cleanup'
import {
  listKnotportUninstallSshHosts,
  removeKnotportUninstallSshHostHooks
} from '../uninstall/knotport-uninstall-ssh-hosts'
import { stopTerminalDaemonsForUninstall } from '../daemon/providers/lifecycle/daemon-uninstall-shutdown'
import { isLocalTerminalDaemonLive } from '../daemon/launch/local-terminal-daemon-stop'
import { readLocalCliInstallStatus, removeLocalCliRegistration } from './cli'

async function createHost(store: Store): Promise<KnotportUninstallHost> {
  const userDataPath = app.getPath('userData')
  return {
    platform: process.platform,
    homeDir: homedir(),
    userDataPath,
    uid: process.getuid?.() ?? 0,
    identity: await resolveKnotportInstallIdentity({
      platform: process.platform,
      isPackaged: app.isPackaged,
      exePath: app.getPath('exe'),
      homeDir: homedir(),
      env: process.env,
      linuxPackageType: process.platform === 'linux' ? getLinuxRootPackageType() : null
    }),
    disableAgentStatusHooks: async () => {
      await store.updateSettingsAndFlush(
        { agentStatusHooksEnabled: false },
        { notifyListeners: true }
      )
      // Settle the agent-view disable so it can't rewrite the marker after cleanup deletes it.
      await getClaudeAgentViewService().reconcile(store.getSettings())
    },
    launchSettings: store.getSettings(),
    getCliStatus: readLocalCliInstallStatus,
    removeCli: removeLocalCliRegistration,
    listHosts: () => listKnotportUninstallSshHosts(userDataPath),
    removeHostHooks: (hostId) => removeKnotportUninstallSshHostHooks(userDataPath, hostId),
    isTerminalDaemonLive: () => isLocalTerminalDaemonLive(userDataPath),
    stopTerminalDaemon: () => stopTerminalDaemonsForUninstall(userDataPath)
  }
}

async function openWindowsUninstaller(appPath: string | null): Promise<void> {
  const uninstaller =
    process.platform === 'win32' && appPath ? await findWindowsUninstaller(appPath) : null
  if (!appPath || !uninstaller) {
    throw new Error('The Knotport uninstaller was not found.')
  }
  const child = spawnDetachedWithoutInheritance({ program: uninstaller, args: [], cwd: appPath })
  child.unref()
  // Quit only once it starts; a refused launch rejects to Settings' error toast.
  await once(child, 'spawn')
}

export function registerKnotportUninstallHandlers(
  store: Store,
  ipc: IpcHandleRegistrar = ipcMain
): void {
  // Steps update the plan the renderer last read, so retries keep earlier results.
  let current: KnotportUninstallPlan | null = null

  ipc.handle('knotportUninstall:getPlan', async (): Promise<KnotportUninstallPlan> => {
    current = await buildKnotportUninstallPlan(await createHost(store))
    return current
  })

  ipc.handle(
    'knotportUninstall:runStep',
    async (_event, args: KnotportUninstallRunStepArgs): Promise<KnotportUninstallPlan> => {
      if (!KNOTPORT_UNINSTALL_STEPS.includes(args?.step)) {
        throw new Error(`Unknown uninstall step: ${String(args?.step)}`)
      }
      const only = Array.isArray(args.only)
        ? args.only.filter((id): id is string => typeof id === 'string')
        : undefined
      const host = await createHost(store)
      current = await runKnotportUninstallStep(
        current ?? (await buildKnotportUninstallPlan(host)),
        args.step,
        host,
        only
      )
      return current
    }
  )

  ipc.handle(
    'knotportUninstall:finish',
    async (_event, action: KnotportUninstallFinishAction): Promise<void> => {
      const appPath = current?.appPath ?? (await createHost(store)).identity.appPath
      if (action === 'reveal-app') {
        if (appPath) {
          shell.showItemInFolder(appPath)
        }
        return
      }
      if (action === 'open-windows-uninstaller') {
        await openWindowsUninstaller(appPath)
        quitProcess()
        return
      }
      if (action === 'quit') {
        quitProcess()
      }
    }
  )
}
