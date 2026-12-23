// The folder a conversation's result files are made in, for everyone who may use the bot there.
import { mkdir, symlink } from 'node:fs/promises'
import { join } from 'node:path'
import { hardensNonOwnerTurns } from '../../security/ordinary-owner-authority'
import { resolveConversationSandboxCwd } from './non-owner-tool-policy'

/** Under the owner's folder for the chat, so the Files panel shows what is made there. */
const SHARED_FOLDER_LINK = 'shared'

/**
 * The folder other people's turns in this conversation start in, made ready for the owner's turn to
 * leave result files there. The owner's own `files/` stays out of their reach. Null where those turns
 * have their file tools cut off.
 */
export async function prepareConversationSharedFolder(args: {
  conversationId: string
  scopeDir: string
  sandboxRoot?: string
}): Promise<string | null> {
  if (hardensNonOwnerTurns()) {
    return null
  }
  const folder = resolveConversationSandboxCwd(args.conversationId, args.sandboxRoot)
  await mkdir(folder, { recursive: true, mode: 0o700 })
  // Already there after the first turn, and only a shortcut: the folder works without it.
  await symlink(folder, join(args.scopeDir, SHARED_FOLDER_LINK), 'junction').catch(() => {})
  return folder
}
