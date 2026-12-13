import { readFile } from 'node:fs/promises'
import { isAbsolute, join, relative, sep } from 'node:path'
import { KNOTPORTD_NODE_RUNTIME_MARKER_FILENAME } from '../../../shared/remote-runtime/knotportd-distribution/knotportd-artifacts'
import {
  knotportdPendingActivationPath,
  parseKnotportdPendingActivationIntent
} from '../../../shared/remote-runtime/serve-supervisor/knotportd-supervised-update-handoff'
import { canonicalPath } from '../../filesystem/nearest-existing-realpath'
import {
  KNOTPORTD_INSTALL_MODEL,
  remoteInstallVersionDirRegex
} from '../../managed-server/install/remote-install-model'
import { computeRemoteInstallDir } from '../../managed-server/install/remote-versioned-install'

export type SlotOwner = { version: string } | 'unknown' | 'outside'

/** The slot a path lives in; `unknown` is under the slot store but in no slot, `outside` is elsewhere. */
export async function slotVersionOwning(path: string, remoteRoot: string): Promise<SlotOwner> {
  const below = relative(remoteRoot, await canonicalPath(path))
  if (below === '' || below === '..' || below.startsWith(`..${sep}`) || isAbsolute(below)) {
    return below === '' ? 'unknown' : 'outside'
  }
  const version = remoteInstallVersionDirRegex(KNOTPORTD_INSTALL_MODEL).exec(
    below.split(sep)[0]
  )?.[1]
  return version ? { version } : 'unknown'
}

export async function readSlotRuntimePins(
  userDataPath: string,
  versions: readonly string[]
): Promise<string[]> {
  const pins = new Set<string>()
  for (const version of versions) {
    const slotDir = computeRemoteInstallDir(KNOTPORTD_INSTALL_MODEL, userDataPath, version, 'posix')
    const sha = await readFile(join(slotDir, KNOTPORTD_NODE_RUNTIME_MARKER_FILENAME), 'utf8').catch(
      () => ''
    )
    // A missing slot or marker adds no pin; the store keeps any runtime a slot still references.
    if (/^[a-f0-9]{64}$/.test(sha.trim())) {
      pins.add(sha.trim())
    }
  }
  return [...pins]
}

/** The install an accepted request is about to cut over to; null when none is pending. */
export async function readPendingCandidateVersion(userDataPath: string): Promise<string | null> {
  const raw = await readFile(knotportdPendingActivationPath(userDataPath), 'utf8').catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') {
        return null
      }
      throw error
    }
  )
  return raw === null
    ? null
    : (parseKnotportdPendingActivationIntent(raw)?.candidateVersion ?? null)
}
