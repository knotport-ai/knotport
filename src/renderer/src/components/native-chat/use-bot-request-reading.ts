// What a request card knows of how its request stands, read from Knotport's record as the asked bot's
// chat changes. A card can sit in closed updates or scroll out of a long run of them, so the reading
// belongs to the request, not to the card: every card of it shows what was last read.
import { createContext, useCallback, useContext, useEffect, useSyncExternalStore } from 'react'
import { useListening } from '../listening/listening-store'
import { callBotRpc } from '@/lib/bot-hosts'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { getRuntimeTargetHostId } from '@/runtime/rpc/targets/runtime-client-target'
import { onBotsChanged } from '@/lib/bots-changed-window-event'
import { onPeerMailReturned } from '@/lib/peer-mail-returned-window-event'
import { useWorktreeActivityStatus } from '@/components/sidebar/workspace-card/activity/use-worktree-activity-status'
import type { WorktreeStatus } from '../../../../shared/worktree/row-display/worktree-status-rollup'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import type { Bot } from '../../../../shared/bot-types'
import {
  botRequestCardRereads,
  botRequestReplyOf,
  type BotRequestCardReading
} from '../../../../shared/bots/bot-request-card'
import { botRequestAnswerOpener } from '../../../../shared/bots/bot-request-answer-opener'
import { foldBotRequestMail } from './bot-request-folded-mail'
import { useNativeChatVisualOwner } from './media/visuals/native-chat-visual-owner'

export type BotRequestReading = BotRequestCardReading & {
  /** Its answer landed while this window waited for it, and no other row shows it. */
  opens: boolean
  /** Counts the replies read here: an acceptance, then its result. 0 while none came. */
  reply: number
}

const NOT_READ: BotRequestReading = {
  outcome: null,
  answer: null,
  mailIds: [],
  opens: false,
  reply: 0
}
const answerOpens = botRequestAnswerOpener()
// Each request's last reading and its place among the reads, for the window's life, as the mail its
// cards took in is.
const lastReadings = new Map<string, { reading: BotRequestReading; asked: number }>()
const listeners = new Map<string, Set<() => void>>()
/** The latest reply of each request a card has shown. */
const shownReplies = new Map<string, number>()
let readsAsked = 0

/** Around the cards of updates that follow their own requests: whether the updates are open. Null for a
 *  card on its own, which follows its request itself. */
export const NativeChatFollowedRequestsContext = createContext<boolean | null>(null)

/** Whether a card has drawn this reply to the request where the reader could see it. */
export function botRequestReplyShown(messageId: string, reply: number): boolean {
  return (shownReplies.get(messageId) ?? 0) >= reply
}

/** Notes that a card draws its answer. Updates being closed show it to nobody, though still drawn. */
export function useShowsBotRequestReply(
  messageId: string | undefined,
  reply: number,
  answered: boolean
): void {
  const updatesOpen = useContext(NativeChatFollowedRequestsContext)
  const shows = answered && updatesOpen !== false
  useEffect(() => {
    if (shows && messageId !== undefined) {
      shownReplies.set(messageId, reply)
    }
  }, [messageId, reply, shows])
}

/** What a card's open state is kept by. A reply that opens it starts anew, so a result shows even when the
 *  reader closed the card on the acceptance. */
export function botRequestDisclosureKey(
  cardId: string,
  { opens, reply }: BotRequestReading
): string | undefined {
  if (!cardId) {
    return undefined
  }
  return opens ? `bot-request:${cardId}:${reply}` : `bot-request:${cardId}`
}

/** Before a read: what takes its result. One asked for before the result now shown only folds its mail. */
function askReading(messageId: string): (result: BotRequestCardReading) => void {
  const asked = (readsAsked += 1)
  return (result) => {
    foldBotRequestMail(result.mailIds ?? [])
    const last = lastReadings.get(messageId)
    if (asked < (last?.asked ?? 0)) {
      return
    }
    const before = last?.reading ?? NOT_READ
    const came = botRequestReplyOf(result)
    const reading = {
      ...result,
      opens: answerOpens(messageId, result),
      reply: before.reply + (came !== null && came !== botRequestReplyOf(before) ? 1 : 0)
    }
    lastReadings.set(messageId, { reading, asked })
    listeners.get(messageId)?.forEach((changed) => changed())
  }
}

function useReading(messageId: string | undefined): BotRequestReading {
  const subscribe = useCallback(
    (changed: () => void) => {
      if (messageId === undefined) {
        return () => {}
      }
      const mine = listeners.get(messageId) ?? new Set()
      listeners.set(messageId, mine.add(changed))
      return () => {
        mine.delete(changed)
        if (mine.size === 0 && listeners.get(messageId) === mine) {
          listeners.delete(messageId)
        }
      }
    },
    [messageId]
  )
  return useSyncExternalStore(
    subscribe,
    () => (messageId === undefined ? undefined : lastReadings.get(messageId)?.reading) ?? NOT_READ
  )
}

/** A request to a bot this window lists. Nothing is read for one Knotport refused to send. */
export function useBotRequestReading(
  bot: Bot,
  messageId: string | undefined,
  sentAt: number | null
): { reading: BotRequestReading; status: WorktreeStatus } {
  const status = useWorktreeActivityStatus(folderWorkspaceKey(bot.folderWorkspaceId))
  const reading = useReading(messageId)
  const follows = useContext(NativeChatFollowedRequestsContext) === null
  const { hostId } = bot
  // An answer or a dropped request lands as that bot's chat changes, so each change rereads it.
  const settled = reading.outcome !== null
  useEffect(() => {
    if (!follows || !messageId || !botRequestCardRereads(settled, sentAt, Date.now())) {
      return
    }
    void callBotRpc<BotRequestCardReading>({ hostId }, 'bots.request.outcome', { messageId })
      .then(askReading(messageId))
      .catch(() => {})
  }, [follows, hostId, messageId, settled, sentAt, status, bot.paused, bot.chatSessionId])
  return { reading, status }
}

/** An ask to an agent on a paired computer, read from the chat's host while it is still open; each bot
 *  change there may be its answer. */
export function useClientAskReading(
  messageId: string | undefined,
  sentAt: number | null
): BotRequestReading {
  const target = useNativeChatVisualOwner()?.target ?? null
  const reading = useReading(messageId)
  const follows = useContext(NativeChatFollowedRequestsContext) === null
  const settled = reading.outcome !== null
  useEffect(() => {
    if (!follows || !target || !messageId || !botRequestCardRereads(settled, sentAt, Date.now())) {
      return
    }
    const read = () =>
      void callRuntimeRpc<BotRequestCardReading>(target, 'bots.request.outcome', {
        messageId,
        onClient: true
      })
        .then(askReading(messageId))
        .catch(() => {})
    read()
    const hostId = getRuntimeTargetHostId(target)
    // Its answer comes back as peer mail, also on a host with no bots to announce a change.
    const stops = [onBotsChanged(read, hostId), onPeerMailReturned(read, hostId)]
    return () => stops.forEach((stop) => stop())
  }, [follows, target, messageId, settled, sentAt])
  return reading
}

/** Whether the owner's thread already shows what came of the request, so its card keeps to navigation. */
export function useHasListeningReceipt(messageId: string | undefined): boolean {
  return useListening(
    (state) =>
      !!messageId?.startsWith('msg_item_') &&
      Object.values(state.threads).some((thread) =>
        thread.rows.some((row) => {
          const receipt = row.answer?.delegation
          return (
            receipt &&
            receipt !== 'pending' &&
            receipt.uid &&
            `msg_item_${receipt.uid.replaceAll('-', '')}` === messageId
          )
        })
      )
  )
}
