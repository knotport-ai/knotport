import { botGroupTurnChainOperations } from '../../shared/bots/bot-group-journal'
import type { BotGroupRuntime } from './bot-group-runtime'
import type { AgentJournalRenderItem } from '../../shared/agent-session/journal/agent-session-journal-types'
import { rootAssistantProse } from '../../shared/agent-session/requests/structured-agent-session-latest-request'
import { stripQuietBotMarker } from '../../shared/bot-quiet-result'
import { sliceTailAtCodeUnitLimit } from '../../shared/text/surrogate-safe-text-slice'
import { indexBotGroupJournal } from '../../shared/bots/bot-group'

// Frozen group turns are validated by older clients' BotGroupMessageSchema; strip display-only context usage.
export function indexFrozenBotGroupJournal(
  snapshot: Parameters<typeof indexBotGroupJournal>[0],
  turnAnchors?: Parameters<typeof indexBotGroupJournal>[1]
): ReturnType<typeof indexBotGroupJournal> {
  let sanitized: AgentJournalRenderItem[] | null = null
  for (let i = 0; i < snapshot.items.length; i++) {
    const item = snapshot.items[i]
    if (item.body.kind === 'turn' && item.body.contextUsage !== undefined) {
      if (!sanitized) {
        sanitized = snapshot.items.slice(0, i)
      }
      const { contextUsage: _contextUsage, ...body } = item.body
      sanitized.push({ ...item, body })
    } else if (sanitized) {
      sanitized.push(item)
    }
  }
  return indexBotGroupJournal(sanitized ? { ...snapshot, items: sanitized } : snapshot, turnAnchors)
}

// Unlike a finished answer, this segment includes visible progress before a tool call.
// It belongs to room history only. Only the final segment can trigger reply routing.
function earlierProse(items: readonly AgentJournalRenderItem[]): string | null {
  const text = items
    .map((row) => stripQuietBotMarker(rootAssistantProse(row)).trim())
    .filter(Boolean)
    .join('\n\n')
  return text ? sliceTailAtCodeUnitLimit(text, 16_000) : null
}

/** Idempotent on a read after restart and at turn end. Read current rows inside the transaction. */
export function freezeGroupCorrections(
  groups: BotGroupRuntime,
  sessionId: string,
  snapshot: Parameters<typeof indexBotGroupJournal>[0]
) {
  const joined = new Set(
    snapshot.submissions.flatMap((send) =>
      send.botJoin && send.steerIntoTurnItemId ? [send.steerIntoTurnItemId] : []
    )
  )
  if (!joined.size) {
    return
  }
  const read = indexFrozenBotGroupJournal(snapshot)
  for (const itemId of joined) {
    const chain = botGroupTurnChainOperations(snapshot, itemId)
    groups.store.transaction(() => {
      for (let i = 1; i < chain.length; i++) {
        const prior = groups.store.operationMessage(chain[i - 1])
        const next = groups.store.operationMessage(chain[i])
        const turn = prior?.turns.find(
          (row) => row.sessionId === sessionId && row.operationId === chain[i - 1]
        )
        if (
          !prior ||
          !next ||
          !turn?.ownerPost ||
          turn.continuedBy ||
          prior.groupId !== next.groupId ||
          prior.threadId !== next.threadId ||
          !next.turns.some(
            (row) =>
              row.ownerPost &&
              row.sessionId === sessionId &&
              row.botId === turn.botId &&
              row.operationId === chain[i] &&
              row.steerIntoTurnItemId === itemId
          )
        ) {
          continue
        }
        const frozenItems = read(turn.operationId, turn.workerDispatchIds)
        groups.store.update({
          ...prior,
          turns: prior.turns.map((row) =>
            row === turn
              ? {
                  ...row,
                  continuedBy: chain[i],
                  frozenItems,
                  reply: earlierProse(frozenItems)
                }
              : row
          )
        })
      }
    })
  }
}
