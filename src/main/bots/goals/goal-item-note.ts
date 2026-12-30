// What Knotport says on the item of a proposal it left alone: why it would have ended it, or why a yes given
// there can't start yet. Said once for each reason, and to nobody else: it mails no chat.
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import type { StoredGoalProposal } from './goal-proposal-row'

const GOAL_CONFLICT = 'goal-conflict'

export async function noteOnItem(
  runtime: KnotportRuntimeService,
  { id, itemUid }: Pick<StoredGoalProposal, 'id' | 'itemUid'>,
  note: string
): Promise<void> {
  if (itemUid === null || !(await runtime.goals.noteConflict(id, note))) {
    return
  }
  const items = runtime.botItems.store()
  await items.knotportComment(itemUid, note, GOAL_CONFLICT)
  const item = await items.get(itemUid)
  runtime.botItems.changed(item ? [item] : [])
}
