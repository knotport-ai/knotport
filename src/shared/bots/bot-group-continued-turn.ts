import type {
  AgentJournalRenderItem,
  AgentJournalSubmission
} from '../agent-session/journal/agent-session-journal-types'

type Boundary = NonNullable<AgentJournalSubmission['botJoin']>

export function groupCorrectionChain(
  sends: readonly AgentJournalSubmission[],
  opener: AgentJournalSubmission | undefined,
  turnId: string
) {
  if (!opener?.ownerBotId || opener.dispatchState !== 'accepted') {
    return []
  }
  const corrections = sends
    .filter(
      (send) =>
        send.ownerBotId === opener.ownerBotId &&
        send.dispatchState === 'accepted' &&
        send.answeredInTurn?.via === 'steer' &&
        send.answeredInTurn.turnItemId === turnId &&
        send.steerIntoTurnItemId === turnId &&
        send.botJoin
    )
    .sort((a, b) => a.botJoin!.sequence - b.botJoin!.sequence)
  return [opener, ...corrections]
}

/** The lifecycle is shared. Only the last segment still follows the live turn. */
export function groupReplySegment(
  rows: readonly AgentJournalRenderItem[],
  start?: Boundary,
  end?: Boundary
): AgentJournalRenderItem[] {
  return rows.flatMap((row): AgentJournalRenderItem[] => {
    const { body, itemId, sequence } = row
    if (body.kind === 'turn') {
      return end ? [{ ...row, body: { ...body, state: 'completed', outcome: undefined } }] : [row]
    }
    const inside = (!start || sequence > start.sequence) && (!end || sequence < end.sequence)
    if (body.kind !== 'message' || body.role !== 'assistant') {
      return inside ? [row] : []
    }
    const from = start?.text[itemId],
      to = end?.text[itemId]
    if (!inside && !from && !to) {
      return []
    }
    const blocks = body.blocks.flatMap((block, i): (typeof body.blocks)[number][] => {
      if (block.type !== 'text') {
        return inside ? [block] : []
      }
      const text = block.text.slice(from?.[i] ?? 0, end ? (to?.[i] ?? 0) : undefined)
      return text ? [{ ...block, text }] : []
    })
    return blocks.length ? [{ ...row, body: { ...body, blocks } }] : []
  })
}
