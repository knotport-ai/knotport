// Files named on this machine are copied into its chat store, never read further than the namer may:
// the owner's picker or drop lets Knotport read a file, but a bot gets only what its own guard lets it read.

import { constants } from 'node:fs'
import { copyFile, realpath, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, isAbsolute } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  AGENT_SESSION_ATTACHMENT_MAX_BYTES,
  type AgentSessionAttachmentPathCopyResult
} from '../../../shared/agent-session/agent-session-attachments'
import type { ImportSkipReason } from '../../../shared/file-import/filesystem-import-result'
import { errnoCodeOrUnknown } from '../../../shared/errors/errno-code'
import { formatByteCeiling } from '../../ipc/runtime-transfers/runtime-import-limits'
import {
  isGuardSecretPath,
  sessionScopeAllows,
  type SessionReadScope
} from '../../security/session-read-scope'
import type { AgentSessionAttachmentStore } from './agent-session-attachment-store'
import { parseAgentSessionAttachmentStorePath } from './agent-session-attachment-references'

type CopyStore = Pick<AgentSessionAttachmentStore, 'rootDir' | 'storeWith'>

/** Who named the paths: the owner by default; a session caller reads only within its `readScope`. */
export type HostPathAccess = {
  home?: string
  readScope?: SessionReadScope
}

type Refusal =
  | { status: 'skipped'; reason: ImportSkipReason }
  | { status: 'failed'; reason: string; overLimit?: true }

type CopyOutcome = { status: 'attached'; path: string } | Refusal

export type AdmittedHostFile =
  | { status: 'file'; real: string; size: number }
  | { status: 'folder' }
  | Refusal

class OverLimit extends Error {}

function overLimit(sourcePath: string, byteLength: number): Refusal {
  return {
    status: 'failed',
    overLimit: true,
    reason:
      `'${basename(sourcePath)}' is ${formatByteCeiling(byteLength)}, over the ` +
      `${formatByteCeiling(AGENT_SESSION_ATTACHMENT_MAX_BYTES)} chat attachment limit`
  }
}

function unreadable(error: unknown): Refusal {
  const code = errnoCodeOrUnknown(error)
  if (code === 'ENOENT' || code === 'ENOTDIR') {
    return { status: 'skipped', reason: 'missing' }
  }
  if (code === 'EACCES' || code === 'EPERM') {
    return { status: 'skipped', reason: 'permission-denied' }
  }
  return { status: 'failed', reason: error instanceof Error ? error.message : String(error) }
}

/** A `file://` link as the path it names; anything else as it is. */
export function hostPathOfFileUrl(path: string): string {
  if (!/^file:\/\//i.test(path)) {
    return path
  }
  try {
    return fileURLToPath(path)
  } catch {
    return path
  }
}

/** The file at `sourcePath` as its real path, when the namer may read it: never a guard secret (even
 *  through a link), and for a session caller only inside what its own guard lets it read. */
export async function admitHostFile(
  sourcePath: string,
  access: HostPathAccess = {}
): Promise<AdmittedHostFile> {
  const path = hostPathOfFileUrl(sourcePath)
  if (!isAbsolute(path)) {
    return { status: 'skipped', reason: 'missing' }
  }
  const home = access.home ?? homedir()
  let real: string
  try {
    real = await realpath(path)
  } catch (error) {
    return unreadable(error)
  }
  // The same answer as a missing file, so a refusal tells a session nothing about what is there.
  if (
    isGuardSecretPath(path, home) ||
    isGuardSecretPath(real, home) ||
    (access.readScope && !(await sessionScopeAllows(access.readScope, real)))
  ) {
    return { status: 'skipped', reason: 'permission-denied' }
  }
  let info: Awaited<ReturnType<typeof stat>>
  try {
    info = await stat(real)
  } catch (error) {
    return unreadable(error)
  }
  if (info.isDirectory()) {
    return { status: 'folder' }
  }
  return info.isFile()
    ? { status: 'file', real, size: info.size }
    : { status: 'skipped', reason: 'unsupported' }
}

/** One named path as the path the message should name: a copy in the store under the file's own
 *  name, or (for the owner) a stored path, or a folder kept where it is. */
export async function copyLocalFileIntoAttachmentStore(
  store: CopyStore,
  sourcePath: string,
  access: HostPathAccess & { folders?: 'keep' | 'refuse' } = {}
): Promise<CopyOutcome> {
  const path = hostPathOfFileUrl(sourcePath)
  // An edited or re-sent message's copy is reused; a session reads stored files only through its scope.
  const owner = !access.readScope || access.readScope.kind === 'unrestricted'
  if (owner && parseAgentSessionAttachmentStorePath(store.rootDir, path)) {
    return { status: 'attached', path }
  }
  const admitted = await admitHostFile(path, access)
  if (admitted.status === 'folder') {
    return access.folders === 'refuse'
      ? { status: 'skipped', reason: 'unsupported' }
      : { status: 'attached', path }
  }
  if (admitted.status !== 'file') {
    return admitted
  }
  if (admitted.size > AGENT_SESSION_ATTACHMENT_MAX_BYTES) {
    return overLimit(path, admitted.size)
  }
  try {
    const stored = await store.storeWith(basename(path), async (partPath) => {
      // A clone where the volume can (APFS), else a byte copy.
      await copyFile(admitted.real, partPath, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE)
      const copied = (await stat(partPath)).size
      if (copied > AGENT_SESSION_ATTACHMENT_MAX_BYTES) {
        throw new OverLimit(String(copied))
      }
    })
    return { status: 'attached', path: stored }
  } catch (error) {
    return error instanceof OverLimit ? overLimit(path, Number(error.message)) : unreadable(error)
  }
}

/** Each path, in input order, as `copyLocalFileIntoAttachmentStore` names it. */
export async function copyLocalPathsIntoAttachmentStore(
  store: CopyStore,
  paths: readonly string[],
  access: HostPathAccess = {}
): Promise<AgentSessionAttachmentPathCopyResult> {
  const result: AgentSessionAttachmentPathCopyResult = { attached: [], skipped: [], failed: [] }
  for (const sourcePath of paths) {
    const outcome = await copyLocalFileIntoAttachmentStore(store, sourcePath, access)
    if (outcome.status === 'attached') {
      result.attached.push({ sourcePath, path: outcome.path })
    } else if (outcome.status === 'skipped') {
      result.skipped.push({ sourcePath, reason: outcome.reason })
    } else {
      result.failed.push({ sourcePath, reason: outcome.reason })
    }
  }
  return result
}
