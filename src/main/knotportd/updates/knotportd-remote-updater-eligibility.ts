// Cheap install facts only: nothing here may import the archive, staging or updater graph.
import { access, constants, readFile, realpath, stat } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import {
  KNOTPORTD_REMOTE_DIRNAME,
  parseKnotportdServerTarballManifest
} from '../../../shared/remote-runtime/serve-supervisor/knotportd-supervised-update-handoff'
import { KNOTPORTD_ACTIVATION_FILENAME } from '../../managed-server/activation/knotportd-activation-record'
import {
  KNOTPORTD_ACTIVATION_TRANSACTION_DIRNAME,
  KNOTPORTD_ACTIVATION_TRANSACTION_FILENAME
} from '../../managed-server/activation/knotportd-activation-transaction'
import type { LinuxServerArch } from './knotportd-release-source'

export function asLinuxServerArch(platform: NodeJS.Platform, arch: string): LinuxServerArch | null {
  if (platform !== 'linux') {
    return null
  }
  return arch === 'x64' || arch === 'arm64' ? arch : null
}

/** The slot store may not exist yet; its nearest existing ancestor decides. */
export async function probeKnotportdRemoteStoreWritable(
  userDataPath: string,
  signal?: AbortSignal
): Promise<boolean> {
  let candidate = resolve(join(userDataPath, KNOTPORTD_REMOTE_DIRNAME))
  for (;;) {
    signal?.throwIfAborted()
    try {
      await access(candidate, constants.W_OK)
      return true
    } catch (error) {
      if (
        typeof error !== 'object' ||
        error === null ||
        !('code' in error) ||
        error.code !== 'ENOENT'
      ) {
        return false
      }
      const parent = dirname(candidate)
      if (parent === candidate) {
        return false
      }
      candidate = parent
    }
  }
}

/** Base tarballs (`node-tarball`, `standalone-bun`) and `activated-slot` are eligible for supervised updates; `none` is not. */
export type StandaloneKnotportdInstallKind =
  | 'node-tarball'
  | 'activated-slot'
  | 'standalone-bun'
  | 'none'

export async function classifyStandaloneKnotportdInstall(
  installRoot: string,
  userDataPath: string
): Promise<StandaloneKnotportdInstallKind> {
  const parentDir = dirname(resolve(installRoot))
  try {
    const manifest = parseKnotportdServerTarballManifest(
      await readFile(join(parentDir, 'VERSION'), 'utf8')
    )
    if (manifest) {
      await stat(join(parentDir, 'bin', 'knotport-ide'))
      return manifest.runtime === 'standalone-bun' ? 'standalone-bun' : 'node-tarball'
    }
  } catch {
    // Not a base tarball; it may be a slot this profile activated.
  }
  const remoteRoot = resolve(join(userDataPath, KNOTPORTD_REMOTE_DIRNAME))
  // The server resolves its own install root through links; the data root keeps its configured spelling.
  const real = (path: string): Promise<string> => realpath(path).catch(() => path)
  if ((await real(parentDir)) !== (await real(remoteRoot))) {
    return 'none'
  }
  // A first cutover boots the candidate before the activation record is committed.
  const markers = [
    join(remoteRoot, KNOTPORTD_ACTIVATION_FILENAME),
    join(
      remoteRoot,
      KNOTPORTD_ACTIVATION_TRANSACTION_DIRNAME,
      KNOTPORTD_ACTIVATION_TRANSACTION_FILENAME
    )
  ]
  for (const marker of markers) {
    if (await stat(marker).catch(() => null)) {
      return 'activated-slot'
    }
  }
  return 'none'
}
