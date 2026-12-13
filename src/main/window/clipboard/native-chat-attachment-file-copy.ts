import type { AgentSessionAttachmentPathCopyResult } from '../../../shared/agent-session/agent-session-attachments'
import { NATIVE_FILE_DROP_MAX_PATHS } from '../../../shared/file-import/native-file-drop'
import type { AgentSessionAttachmentStore } from '../../native-chat/agent-session-attachments/agent-session-attachment-store'

/** Picked, dropped or pasted files for a structured chat on this machine, copied into its store while
 *  the user's act still lets Knotport read them. */
export async function copyFilesToLocalChatAttachments(
  paths: unknown,
  localChatAttachmentStore?: () => Promise<AgentSessionAttachmentStore | null>
): Promise<AgentSessionAttachmentPathCopyResult> {
  if (
    !Array.isArray(paths) ||
    paths.length > NATIVE_FILE_DROP_MAX_PATHS ||
    !paths.every((path): path is string => typeof path === 'string')
  ) {
    throw new Error('Invalid chat attachment paths')
  }
  const store = await localChatAttachmentStore?.().catch(() => null)
  if (!store) {
    throw new Error('Chat attachments are not available on this computer right now.')
  }
  const { copyLocalPathsIntoAttachmentStore } =
    await import('../../native-chat/agent-session-attachments/agent-session-attachment-path-copy')
  return copyLocalPathsIntoAttachmentStore(store, paths)
}
