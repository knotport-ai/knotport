import { basename } from '@/lib/path'
import {
  readBrowserAttachmentFile,
  releaseBrowserAttachmentFiles
} from '@/lib/files/drop/browser-attachment-files'
import { userNamedFileAccess } from '@/lib/files/access/local-file-access'
import { describeDropSkipReason } from '@/lib/files/drop/drop-skip-reason-copy'
import { extractIpcErrorMessage } from '@/runtime/errors/ipc-error'
import {
  nativeChatAttachFailuresNotice,
  nativeChatAttachmentOwnerChangedNotice,
  nativeChatAttachmentUnreadableNotice
} from './native-chat-attachment-notices'
import type { AgentSessionAttachmentPathCopyResult } from '../../../../../../shared/agent-session/agent-session-attachments'
import type { NativeChatAttachmentOwner } from '../uploads/native-chat-attachment-owner'
import { stageNativeChatDraftFile } from '../../drafts/native-chat-draft-attachment-staging'
import { isAgentInlineImagePath } from '../../../../../../shared/native-chat/input/composer/agent-inline-image-types'
import { nativeChatPendingAttachmentScope } from '../chips/native-chat-pending-attachment-scopes'
import type {
  NativeChatAttachmentFocusOptions,
  NativeChatResolvedPathOptions
} from '../uploads/native-chat-resolved-path-ownership'
import type {
  NativeChatPendingAttachmentChips,
  NativeChatReservedAttachment
} from './native-chat-session-attachment-drop'

type LocalAttachmentFailure = { name: string; reason: string }

/** A structured chat here reads only its own store, so its files are copied in now, while the user's act
 *  lets Knotport read them; the agent gets the copies. Browser-held files stay as they are. */
async function copyIntoLocalChatStore(
  entries: NativeChatReservedAttachment[],
  chips: NativeChatPendingAttachmentChips
): Promise<{ copied: NativeChatReservedAttachment[]; failures: LocalAttachmentFailure[] }> {
  const sources = entries.flatMap(({ path }) => (readBrowserAttachmentFile(path) ? [] : [path]))
  let result: AgentSessionAttachmentPathCopyResult
  try {
    result =
      sources.length > 0
        ? await window.api.ui.copyFilesToChatAttachments(sources)
        : { attached: [], skipped: [], failed: [] }
  } catch (error) {
    const reason = extractIpcErrorMessage(error, '')
    result = {
      attached: [],
      skipped: [],
      failed: sources.map((sourcePath) => ({ sourcePath, reason }))
    }
  }
  const copies = new Map(result.attached.map(({ sourcePath, path }) => [sourcePath, path]))
  const reasons = new Map([
    ...result.skipped.map(({ sourcePath, reason }): [string, string] => [
      sourcePath,
      describeDropSkipReason(reason) ?? reason
    ]),
    ...result.failed.map(({ sourcePath, reason }): [string, string] => [sourcePath, reason])
  ])
  const copied: NativeChatReservedAttachment[] = []
  const failures: LocalAttachmentFailure[] = []
  for (const entry of entries) {
    const copy = readBrowserAttachmentFile(entry.path) ? entry.path : copies.get(entry.path)
    if (copy) {
      copied.push({ ...entry, path: copy })
    } else if (chips.drop(entry.chipId)) {
      failures.push({ name: basename(entry.path), reason: reasons.get(entry.path) ?? '' })
    }
  }
  return { copied, failures }
}

async function readableLocalAttachments(
  entries: NativeChatReservedAttachment[],
  chips: NativeChatPendingAttachmentChips,
  stillWanted: () => boolean
): Promise<NativeChatReservedAttachment[] | null> {
  const readable: NativeChatReservedAttachment[] = []
  for (const entry of entries) {
    if (!stillWanted()) {
      return null
    }
    try {
      if (!readBrowserAttachmentFile(entry.path)) {
        await window.api.fs.stat({ filePath: entry.path, access: userNamedFileAccess() })
      }
      readable.push(entry)
    } catch {
      // Skip unreadable paths, matching workspace composer drops.
      chips.drop(entry.chipId)
    }
  }
  return readable
}

export async function attachNativeChatLocalAttachmentPaths(args: {
  reserved: NativeChatReservedAttachment[]
  owner: NativeChatAttachmentOwner
  chips: NativeChatPendingAttachmentChips
  options?: NativeChatAttachmentFocusOptions
  claimedPaths: Set<string>
  isAbandoned: () => boolean
  ownerStillCurrent: () => boolean
  attachResolvedPaths: (
    paths: string[],
    connectionId?: string | null,
    options?: NativeChatResolvedPathOptions
  ) => void
  setNotice: (notice: string | null) => void
}): Promise<void> {
  const {
    reserved,
    owner,
    chips,
    options,
    claimedPaths,
    isAbandoned,
    ownerStillCurrent,
    attachResolvedPaths,
    setNotice
  } = args
  const pending = [...reserved]
  try {
    if (pending.length === 0) {
      return
    }
    const stillWanted = (): boolean => !isAbandoned() && ownerStillCurrent()
    let found: NativeChatReservedAttachment[] | null = null
    let failures: LocalAttachmentFailure[] = []
    if (owner.kind === 'local' && owner.structuredSessionId) {
      if (stillWanted()) {
        const copy = await copyIntoLocalChatStore(pending, chips)
        found = copy.copied
        failures = copy.failures
      }
    } else {
      found = await readableLocalAttachments(pending, chips, stillWanted)
    }
    if (isAbandoned()) {
      return
    }
    if (!ownerStillCurrent() || found === null) {
      setNotice(nativeChatAttachmentOwnerChangedNotice())
      return
    }
    const readable = found
    const failureNotice = failures.length > 0 ? nativeChatAttachFailuresNotice(failures) : null
    if (readable.length === 0) {
      setNotice(failureNotice ?? nativeChatAttachmentUnreadableNotice())
      return
    }
    const prepared = pending.splice(0)
    const retainedPaths = new Set<string>()
    readable.forEach(({ path }) => claimedPaths.add(path))
    attachResolvedPaths(
      readable.map(({ path }) => path),
      undefined,
      {
        ...options,
        destinationIsCurrent: ownerStillCurrent,
        operation: {
          apply: (insertReferences) => {
            const completion = { focus: false, insertReferences }
            let attached = false
            for (const { path, chipId } of readable) {
              const scope =
                owner.kind === 'local' && owner.stagingScope
                  ? nativeChatPendingAttachmentScope(owner.stagingScope, chipId)
                  : null
              const retained = isAgentInlineImagePath(path)
                ? chips.resolve(chipId, path, undefined, completion)
                : chips.attachReferences([{ id: chipId, path }], completion)
              if (retained && scope) {
                retainedPaths.add(path)
                stageNativeChatDraftFile(scope, path)
              }
              attached = retained || attached
            }
            return attached
          },
          cancel: () => {
            prepared.forEach(({ chipId }) => chips.drop(chipId))
            releaseBrowserAttachmentFiles(
              readable.filter(({ path }) => !retainedPaths.has(path)).map(({ path }) => path)
            )
          }
        }
      }
    )
    // Insertions clear notices, so report the files that didn't attach afterward.
    if (failureNotice) {
      setNotice(failureNotice)
    }
  } catch {
    setNotice(nativeChatAttachmentUnreadableNotice())
  } finally {
    for (const { chipId } of pending) {
      chips.drop(chipId)
    }
  }
}
