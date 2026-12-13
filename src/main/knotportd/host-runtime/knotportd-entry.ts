import process from 'node:process'
import { startBackendCore } from '../../backend/core-runtime'
import { resolveUserDataPath } from './knotportd-app-paths'
import { prepareKnotportdCliLauncher } from '../serve-startup/knotportd-cli-launcher'
import { installKnotportdHostAdapters, runKnotportdQuitHandlers } from './knotportd-host-adapters'
import { prepareKnotportdSecretStoreAndMigrate } from '../credentials/knotportd-secret-store-startup'
import type { KnotportdHandle, KnotportdOptions } from '../serve-startup/knotportd-start-contract'
import { stampRuntimeSourceEnv } from '../../../shared/remote-runtime/host-catalog/runtime-source-env'
import { KNOTPORT_SERVE_SUPERVISED_ENV } from '../../../shared/remote-runtime/serve-supervisor/serve-supervised-terminal-durability'
import { trackManagedProviderRelayOwnership } from '../../provider-relay/provider-relay-ownership'

/** Resolve after transport readiness publishes the desktop-compatible serve payload. */
export async function startKnotportd(options: KnotportdOptions = {}): Promise<KnotportdHandle> {
  installKnotportdHostAdapters()
  trackManagedProviderRelayOwnership()
  // Inherited terminal identity must not fence knotportd’s CLI children to the launching desktop.
  stampRuntimeSourceEnv(process.env, null)
  const userDataPath = resolveUserDataPath()
  // Override inherited data roots so CLI-shared Codex homes resolve on this host.
  process.env.KNOTPORT_USER_DATA_PATH = userDataPath
  return startBackendCore({
    userDataPath,
    supervised: process.env[KNOTPORT_SERVE_SUPERVISED_ENV] === '1',
    options,
    prepareCliLauncher: prepareKnotportdCliLauncher,
    prepareSecrets: prepareKnotportdSecretStoreAndMigrate,
    runQuitHandlers: runKnotportdQuitHandlers
  })
}
