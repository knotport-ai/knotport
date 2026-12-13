import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { isWindowsUserAgent } from '@/app-shell/platform/user-agent-platform'
import { userNamedFileAccess } from '@/lib/files/access/local-file-access'
import { useAppStore } from '@/store/index'
import { findKnownWorktreeById } from '@/store/slices/worktrees/listing/detected-worktree-meta'
import { chatWorkspaceByTabId as findTerminalTabWorktreeId } from '../../../../lib/agent-session/tab-identity/structured-chat-tab-index'
import { pastedLocalFilePaths } from '../../../../../../shared/native-chat/input/composer/pasted-local-file-paths'
import { isPathInsideOrEqual } from '../../../../../../shared/file-access/cross-platform-path'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../../shared/execution-host/execution-host'
import type { NativeChatAttachmentOwner } from '../uploads/native-chat-attachment-owner'

/** A paste naming only files on this machine, for a structured chat here: null pastes the text now,
 *  else it settles to the paths to attach, or null once a path proves to be no file. Files in the chat's
 *  own workspace stay text, since its agent reads them there. */
export function nativeChatPastedLocalFiles(
  text: string,
  owner: NativeChatAttachmentOwner,
  workspace: { structuredWorktreeId?: string; terminalTabId: string }
): Promise<string[] | null> | null {
  const paths = isWebClientLocation() ? null : pastedLocalFilePaths(text, isWindowsUserAgent())
  if (!paths || owner.kind !== 'local' || !owner.structuredSessionId) {
    return null
  }
  const state = useAppStore.getState()
  const worktreeId =
    workspace.structuredWorktreeId ??
    findTerminalTabWorktreeId(state.tabsByWorktree, workspace.terminalTabId)
  const root = worktreeId
    ? findKnownWorktreeById(state, worktreeId, LOCAL_EXECUTION_HOST_ID)?.path
    : undefined
  if (root && paths.some((path) => isPathInsideOrEqual(root, path))) {
    return null
  }
  return Promise.all(
    paths.map((filePath) => window.api.fs.stat({ filePath, access: userNamedFileAccess() }))
  ).then(
    (found) => (found.every(({ isDirectory }) => !isDirectory) ? paths : null),
    () => null
  )
}
