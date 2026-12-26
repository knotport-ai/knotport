// What a goal's prep run may do: read as a look does, and edit files in the worktree made for it.
// It never commits, pushes or sends: Knotport commits its work and brings it to the owner.
import { lookAroundToolDecision, type LookAroundToolDecision } from '../bot-look-around-policy'
import { isConversationFolderEdit } from '../shared-groups/conversation-folder-edit'

export const GOAL_PREP_EDIT_TOOLS: ReadonlySet<string> = new Set([
  'Write',
  'Edit',
  'MultiEdit',
  'NotebookEdit'
])

export const GOAL_PREP_OUTSIDE_REFUSAL =
  'Preparing a draft may only change files in this worktree, leaving agent instructions and dot folders alone. Knotport commits the result; describe anything else in your reply.'

/** One answer for every agent whose tool calls the host decides. Without a worktree nothing is
 *  editable. */
export async function goalPrepToolDecision(
  toolName: string,
  input: unknown,
  worktree: string | undefined
): Promise<LookAroundToolDecision> {
  if (!GOAL_PREP_EDIT_TOOLS.has(toolName)) {
    return lookAroundToolDecision(toolName, input)
  }
  const inside =
    worktree !== undefined &&
    typeof input === 'object' &&
    input !== null &&
    (await isConversationFolderEdit(toolName, { ...input }, worktree))
  return inside ? { decision: 'allow' } : { decision: 'deny', reason: GOAL_PREP_OUTSIDE_REFUSAL }
}

/** The same rule for an agent that names the files an edit touches rather than its tool. */
export async function goalPrepEditsAllowed(
  paths: readonly string[],
  worktree: string | undefined
): Promise<boolean> {
  if (worktree === undefined || paths.length === 0) {
    return false
  }
  const answers = await Promise.all(
    paths.map((path) => isConversationFolderEdit('Edit', { file_path: path }, worktree))
  )
  return answers.every(Boolean)
}
