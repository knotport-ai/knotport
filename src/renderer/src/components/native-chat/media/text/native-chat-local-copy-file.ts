import type { ChatCopyFile } from '@/lib/clipboard/attachments/chat-attachment-copy'
import type { RuntimeFileOperationArgs } from '@/runtime/files/runtime-file-client-types'
import {
  nativeChatAttachmentPaths,
  nativeChatTextAttachmentParts
} from '../../../../../../shared/native-chat/attachments/native-chat-text-attachment-references'

/** A chat file this computer has. A chat on another machine names paths this one can't copy. */
export function nativeChatLocalCopyFile(
  path: string,
  runtimeContext: RuntimeFileOperationArgs | null | undefined
): ChatCopyFile | null {
  const elsewhere =
    !runtimeContext ||
    runtimeContext.target.kind !== 'local' ||
    Boolean(runtimeContext.connectionId) ||
    runtimeContext.expectedExecutionHostId?.startsWith('ssh:')
  return elsewhere ? null : { kind: 'local', path }
}

/** The files of a prompt that is nothing but its attachments; empty when it also has words. */
export function nativeChatFileOnlyPaths(markdown: string): string[] {
  const paths = nativeChatAttachmentPaths(markdown)
  if (paths.length === 0) {
    return []
  }
  const attached = new Set(paths)
  const parts = nativeChatTextAttachmentParts(markdown, true, (path) => attached.has(path))
  return parts.every((part) => part.path !== undefined || !part.text.trim()) ? paths : []
}
