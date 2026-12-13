import { join } from 'node:path'
import { defineMethod } from '../../core'
import { isTauriLocalDesktopWindow } from '../../callers/tauri-local-desktop-caller'
import type { CliInstallStatus } from '../../../../../shared/cli/cli-install-types'
import { CliInstaller } from '../../../../cli/cli-installer'
import { resolveUserDataPath } from '../../../../knotportd/host-runtime/knotportd-app-paths'

// knotportd keeps its launcher at <userData>/cli/bin/knotport, the layout CliInstaller expects of a packaged app.
function tauriCliInstaller(): CliInstaller {
  return new CliInstaller({
    isPackaged: true,
    userDataPath: resolveUserDataPath(),
    resourcesPath: join(resolveUserDataPath(), 'cli')
  })
}

const UNSUPPORTED: CliInstallStatus = {
  platform: process.platform,
  commandName: 'knotport',
  commandPath: null,
  pathDirectory: null,
  pathConfigured: false,
  launcherPath: null,
  installMethod: null,
  supported: false,
  state: 'unsupported',
  currentTarget: null,
  unsupportedReason: 'launch_mode_unavailable',
  detail: 'CLI registration is managed on the Knotport server.'
}

export const CLI_INSTALL_METHODS = [
  defineMethod({
    name: 'cli.installStatus',
    permission: 'host-admin',
    share: 'not-shared',
    params: null,
    handler: async (_params, { callerScope }) =>
      isTauriLocalDesktopWindow(callerScope) ? tauriCliInstaller().getStatus() : UNSUPPORTED
  }),
  defineMethod({
    name: 'cli.install',
    permission: 'host-admin',
    share: 'not-shared',
    params: null,
    handler: async (_params, { callerScope }) =>
      isTauriLocalDesktopWindow(callerScope) ? tauriCliInstaller().install() : UNSUPPORTED
  }),
  defineMethod({
    name: 'cli.remove',
    permission: 'host-admin',
    share: 'not-shared',
    params: null,
    handler: async (_params, { callerScope }) =>
      isTauriLocalDesktopWindow(callerScope) ? tauriCliInstaller().remove() : UNSUPPORTED
  })
]
