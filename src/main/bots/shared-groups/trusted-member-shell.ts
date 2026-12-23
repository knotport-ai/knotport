// Which shell commands a chat held to someone other than the owner may run without a card. The owner
// marked that person "Always trust" and lets the bot act without asking, so ordinary commands run;
// `knotport-guard` names the ones that reach credentials, accounts, this computer or other folders.
import { realpath } from 'node:fs/promises'
import type { GuardBridgeOptions } from '../../security/knotport-guard-bridge'
import { checkShellCommandWithGuard } from '../../security/knotport-guard-bridge'

/** True only when the guard itself answered, by its rules for such chats. Where it is missing (Windows, an
 *  unbuilt checkout), too old, or too slow, the owner is asked as before. */
export async function isTrustedMemberShellCommand(
  command: unknown,
  /** The folder the command runs in, or null once the owner's trust or the bot's setting changed. */
  folder: () => string | null,
  sessionId: string,
  options?: GuardBridgeOptions
): Promise<boolean> {
  const at = folder()
  if (!at || typeof command !== 'string' || !command.trim()) {
    return false
  }
  try {
    const root = await realpath(at)
    const verdict = await checkShellCommandWithGuard(
      command,
      {
        profile: 'workspace-yolo',
        actsFor: 'non_owner',
        tainted: true,
        sessionId,
        writableRoots: [...new Set([root, at])],
        readableRoots: [root]
      },
      options
    )
    return verdict.decision === 'allow_silently' && verdict.memberRules === true && folder() === at
  } catch {
    return false
  }
}
