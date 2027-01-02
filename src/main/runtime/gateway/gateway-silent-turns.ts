// The turns of a page that left nothing to see, told as the desktop chat tells them: nobody asked, they
// went well, and there are no words, files, pull requests, failures or questions of theirs. A turn that
// can't be read whole, on this page or in what this page was sent, is not one: what is beyond the page is
// read for it by `readGatewayPageTurns`.
import type { AgentSessionHistoryPage } from '../../../shared/agent-session/agent-session-wire'
import type { AgentJournalRenderItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import { projectStructuredAgentSessionMessages } from '../../../shared/agent-session/view/structured-agent-session-message-projection'
import { selectStructuredAgentSettledTurns } from '../../../shared/agent-session/view/structured-agent-session-turn-timing'
import { foldBotItemNotes } from '../../../shared/bots/bot-item-note-runs'
import type { NativeChatMessage } from '../../../shared/native-chat/native-chat-types'
import { buildEditSummaries } from '../../../shared/native-chat/tools/native-chat-edit-cards'
import { nativeChatRowRunsPullRequestCreate } from '../../../shared/native-chat/tools/native-chat-opened-pull-requests'
import { nativeChatSilentTurns } from '../../../shared/native-chat/transcript/bot-chat/native-chat-silent-turns'
import { createStructuredQuestionProjection } from '../../../shared/native-chat/transcript/messages/structured-agent-question-projection'
import { projectNativeChatTranscript } from '../../../shared/native-chat/transcript/native-chat-transcript-projection'
import {
  nativeChatRowsInDrawOrder,
  type NativeChatTurnMember
} from '../../../shared/native-chat/transcript/turns/native-chat-turn-grouping'
import {
  nativeChatTurnMembership,
  structuredAgentTurnAnchors
} from '../../../shared/native-chat/transcript/turns/native-chat-turn-membership'
import { nativeChatTurnSettledQuietly } from '../../../shared/native-chat/transcript/turns/native-chat-quiet-turns'
import { selectNativeChatTurnStatuses } from '../../../shared/native-chat/transcript/turns/native-chat-turn-status'
import { projectStructuredKnotportCardItem } from '../../../shared/structured-automation-saved-projection'
import { gatewayEntryIsCut } from './gateway-page-cards'

const leavesWork = (message: NativeChatMessage): boolean =>
  buildEditSummaries(message.blocks).size > 0 || nativeChatRowRunsPullRequestCreate(message)

const asTurnMember = ({ itemId, body }: AgentJournalRenderItem): NativeChatTurnMember => ({
  id: itemId,
  role: body.kind === 'message' ? body.role : 'tool',
  blocks: []
})

/** Entries to tell silent turns from. `hasNewer`: the last turn may go on below them. `wholeTurn`: they
 *  are all there is of this one turn, so none of it is above or below them. */
export type GatewayTurnEntries = Pick<AgentSessionHistoryPage, 'items' | 'latestTurn'> &
  Partial<Pick<AgentSessionHistoryPage, 'submissions' | 'hasNewer'>> & { wholeTurn?: string }

/** The turn records of the page's silent turns, by id. `asksOwner`: whether a row asks the owner
 *  something not known to be answered. */
export function gatewaySilentTurns(
  page: GatewayTurnEntries,
  asksOwner: (rowId: string) => boolean
): ReadonlySet<string> {
  const { items, submissions = [], latestTurn, wholeTurn } = page
  const journal = { items, submissions, latestTurn }
  const { transcript } = createStructuredQuestionProjection(projectStructuredKnotportCardItem)
  const { conversation, subagentRows } = projectNativeChatTranscript(
    projectStructuredAgentSessionMessages(
      items,
      [],
      submissions,
      (rows) => transcript(rows).messages
    ),
    undefined,
    journal
  )
  const { turnKeys, drawOrder } = nativeChatTurnMembership(conversation, journal)
  const drawnKeys = nativeChatRowsInDrawOrder(turnKeys, drawOrder)
  const rows = foldBotItemNotes(
    nativeChatRowsInDrawOrder(conversation, drawOrder),
    drawnKeys,
    false
  )
  const anchors = structuredAgentTurnAnchors(items, submissions, latestTurn)
  // What a turn's own rows don't show: its subagents' work, and entries that weren't sent whole.
  const unseen = new Map<string, true>()
  for (const { message, turnKey } of [...subagentRows.values()].flat()) {
    if (turnKey !== undefined && leavesWork(message)) {
      unseen.set(turnKey, true)
    }
  }
  // An older host doesn't say whose turn an entry is of, so it is told the way the rows' own turns are.
  const entryKeys = nativeChatTurnMembership(items.map(asTurnMember), journal).turnKeys
  items.forEach((item, index) => {
    if (!gatewayEntryIsCut(item)) {
      return
    }
    const key = anchors.get(item.itemId) ?? entryKeys[index]
    if (key !== undefined) {
      unseen.set(key, true)
    }
    const isStated = item.turnScope?.kind === 'turn' || item.turnScope?.kind === 'thread'
    if (!isStated && (key === undefined || !drawnKeys.includes(key))) {
      // Any of them may have done what was cut.
      for (const anchor of anchors.values()) {
        unseen.set(anchor, true)
      }
    }
  })
  if (page.hasNewer) {
    // The rest of its last turn may be further down.
    const last = [...anchors.values()].at(-1)
    if (last !== undefined) {
      unseen.set(last, true)
    }
  }
  const turnStatuses = selectNativeChatTurnStatuses(
    {},
    {
      activeTurnKey: '',
      isWorking: false,
      thinking: false,
      settledByTurn: selectStructuredAgentSettledTurns(items, submissions)
    }
  )
  const silent = new Set(
    nativeChatSilentTurns(
      {
        turnKeys: drawnKeys,
        turnDiffs: unseen,
        receipts: transcript(items).receipts,
        turnStatuses,
        oldestTurnIsWhole: wholeTurn !== undefined
      },
      rows,
      asksOwner
    ).turns
  )
  const whole = wholeTurn === undefined ? undefined : anchors.get(wholeTurn)
  if (
    whole !== undefined &&
    !drawnKeys.includes(whole) &&
    !unseen.has(whole) &&
    nativeChatTurnSettledQuietly(turnStatuses.completedByTurn[whole])
  ) {
    // The desktop shows a turn's work at the first of its rows, and this one has none.
    silent.add(whole)
  }
  const records = [...anchors].filter(([, anchor]) => silent.has(anchor))
  // Two turns told as one are only known to have gone well by the last of them.
  const alone = (anchor: string): boolean =>
    records.filter(([, other]) => other === anchor).length === 1
  return new Set(records.flatMap(([turnItemId, anchor]) => (alone(anchor) ? [turnItemId] : [])))
}
