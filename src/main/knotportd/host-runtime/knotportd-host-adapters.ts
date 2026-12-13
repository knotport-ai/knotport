import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'
import { KNOTPORTD_CLI_PACKAGE_FILENAME } from '../../../shared/remote-runtime/knotportd-distribution/knotportd-artifacts'
import {
  setAppEnvironment,
  type AppEnvironment
} from '../../../shared/app-lifecycle/app-environment'
import { createNodeServiceEnvironment } from '../../backend/node-service-environment'
import { setSecretStore } from '../../../shared/secure-storage/secret-store'
import { resolveKnotportdInstallRoot, resolveKnotportdPath } from './knotportd-app-paths'
import { getKnotportdCliLauncherPath } from '../serve-startup/knotportd-cli-launcher'
import {
  createKnotportdSecretStore,
  type KnotportdSecretStore
} from '../credentials/knotportd-secret-store'
import { setSpeechServiceFactories } from '../../speech/speech-runtime-service'
import { knotportdSpeechServiceFactories } from './knotportd-speech-services'

let quitRegisteredHandlers = (): void => {}

export function runKnotportdQuitHandlers(): void {
  quitRegisteredHandlers()
}

function createNodeAppEnvironment(): AppEnvironment {
  const host = createNodeServiceEnvironment({
    getPath: resolveKnotportdPath,
    getAppPath: () => resolveKnotportdInstallRoot(),
    getVersion: () => process.env.KNOTPORT_VERSION ?? '0.0.0-knotportd',
    isPackaged: () => true,
    getCliLauncherPath: getKnotportdCliLauncherPath
  })
  quitRegisteredHandlers = host.runQuitHandlers
  return host.environment
}

let knotportdSecretStore: KnotportdSecretStore | null = null

export async function prepareKnotportdSecretStore(
  keyDir: string,
  userDataPath: string
): Promise<boolean> {
  if (!knotportdSecretStore) {
    throw new Error(
      'knotportd_secret_store_not_installed — call installKnotportdHostAdapters() first'
    )
  }
  return knotportdSecretStore.prepare({ keyDir, userDataPath })
}

/** Stamp the bundle’s own release so inherited desktop versions cannot misidentify this server. */
export function stampKnotportdAppVersion(
  installRoot: () => string = resolveKnotportdInstallRoot
): void {
  let version: unknown
  try {
    const path = join(installRoot(), ...KNOTPORTD_CLI_PACKAGE_FILENAME.split('/'))
    const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'))
    version = parsed && typeof parsed === 'object' && 'version' in parsed ? parsed.version : null
  } catch {
    return
  }
  if (typeof version === 'string' && version.length > 0) {
    process.env.KNOTPORT_APP_VERSION = version
  }
}

export function installKnotportdHostAdapters(): void {
  stampKnotportdAppVersion()
  setAppEnvironment(createNodeAppEnvironment())
  knotportdSecretStore = createKnotportdSecretStore()
  setSecretStore(knotportdSecretStore)
  setSpeechServiceFactories(knotportdSpeechServiceFactories)
}
