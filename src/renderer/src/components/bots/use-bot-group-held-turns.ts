import { useMemo } from 'react'
import { useAppStore } from '@/store'
import type { AgentJournalRenderItem } from '../../../../shared/agent-session/journal/agent-session-journal-types'
import type { BotGroupTurn } from '../../../../shared/bots/bot-group'
import type { BotGroupRoomRow } from '../../../../shared/bots/bot-group-room-order'
import { nativeChatStepDensity } from '../../../../shared/native-chat/settings/native-chat-appearance-settings'
import { useNativeChatEndedTurnFold } from '../native-chat/conversation/turns/use-native-chat-ended-turn-fold'
import { useNativeChatHeldTurns } from '../native-chat/conversation/turns/use-native-chat-held-turns'
import type { NativeChatRunToggled } from '../native-chat/tools/runs/native-chat-run-toggle-context'
import type { BotGroupSession } from './BotGroupSessionReader'
import type { BotGroupTranscriptRows } from './bot-group-transcript-rows'

const NO_ITEMS: readonly AgentJournalRenderItem[] = []

type TurnWork = Pick<BotGroupTurn, 'continuedBy' | 'reply' | 'revoked'>

export function isBotGroupTurnFinished(turn: Omit<TurnWork, 'revoked'>): boolean {
  return turn.continuedBy !== undefined || turn.reply != null
}

/** Whether a member is at work on a turn, by the turn's own rows. */
export function isBotGroupTurnWorking(
  turn: TurnWork,
  items: readonly AgentJournalRenderItem[]
): boolean {
  if (isBotGroupTurnFinished(turn) || turn.revoked) {
    return false
  }
  const record = items.find((item) => item.body.kind === 'turn')
  return record?.body.kind === 'turn' && record.body.state === 'running'
}

/** The turns a room keeps open, by the main chat's rules. The room holds them, not each turn's own
 *  row: a turn moves to another row as its reply posts, and a long room drops the rows out of view. */
export function useBotGroupHeldTurns({
  roomId,
  messages,
  sessions,
  rows,
  isFollowingEnd
}: {
  roomId: string
  messages: readonly BotGroupRoomRow[]
  sessions: ReadonlyMap<string, BotGroupSession>
  rows: BotGroupTranscriptRows
  isFollowingEnd: () => boolean
}): {
  expandedTurnIds: ReadonlySet<string>
  toggleTurn: (operationId: string) => void
  onRunToggled: NativeChatRunToggled
} {
  const density = useAppStore((state) => nativeChatStepDensity(state.settings))
  const running = useMemo(
    () =>
      messages.flatMap((message) =>
        message.turns
          .filter(
            (turn) =>
              // Read only the few turns still open: a room's sessions report on every streamed frame.
              !isBotGroupTurnFinished(turn) &&
              isBotGroupTurnWorking(
                turn,
                turn.frozenItems ??
                  sessions
                    .get(turn.sessionId)
                    ?.groupTurnItems(turn.operationId, turn.workerDispatchIds) ??
                  NO_ITEMS
              )
          )
          .map((turn) => turn.operationId)
      ),
    [messages, sessions]
  )
  const held = useNativeChatHeldTurns(`bot-group:${roomId}`, running)
  const onRunToggled = useNativeChatEndedTurnFold(held, {
    density,
    turnKeyOfMessage: rows.ownerOf,
    isFollowingEnd
  })
  return { expandedTurnIds: held.expandedTurnIds, toggleTurn: held.toggleTurn, onRunToggled }
}
