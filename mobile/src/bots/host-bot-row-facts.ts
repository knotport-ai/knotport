import { botFaceSeed, isUploadAvatar } from '../../../src/shared/bot-avatar'
import type { Bot } from '../../../src/shared/bot-types'
import { botInitial } from '../../../src/shared/bots/bot-avatar-fallback'
import type { BotRowStatus } from '../../../src/shared/bots/bot-row-status'
import type { ExecutionHostId } from '../../../src/shared/execution-host/execution-host'
import type { BotGroup } from '../../../src/shared/bots/bot-group'
import type {
  BotChatTranslate as Translate,
  BotChatTreeChat,
  BotChatTreeWorker
} from '../../../src/shared/bots/bot-chat-tree'
import type { BotRowLineInput } from '../../../src/shared/bots/bot-row-line'
import type { BotOthersWork } from '../../../src/shared/bots/bot-others-work'
import type { BotSearchRange } from '../../../src/shared/bots/bot-sidebar-search'
import type { BotWorkerTitle } from '../../../src/shared/bots/bot-worker-title'
import type { BotSidebarLineNote } from '../../../src/shared/bots/bot-sidebar-chat-groups'
import type {
  BotSidebarChatTrailing,
  BotSidebarWorkerPaging
} from '../../../src/shared/bots/bot-sidebar-tree'
import type { botGroupStatusOf } from '../../../src/shared/bots/bot-group-status'
import type { botFoldLiveStatus } from '../../../src/shared/bots/bot-sidebar-workspaces'

export type MobileBotAvatarSource =
  /** The face generated from a bot's id. */
  | { kind: 'face'; botId: string; seed: string }
  /** A picture in hand, such as one just picked. */
  | { kind: 'image'; uri: string }
  /** A bot's uploaded picture, drawn once read; until then, its face. */
  | { kind: 'upload'; botId: string; avatar: string; seed: string }
  /** No bot yet (a draft or a proposal): its initial. */
  | { kind: 'text'; text: string }

/** What a bot's row draws over its home folder's row. */
export type MobileBotRowFacts = {
  botId: string
  /** Its chats were read: only its live and unread ones list under it, so it has no fold of its own. */
  listsChats?: true
  avatar: MobileBotAvatarSource
  /** Rolled up with its workspaces, for the bot's own screen. */
  status: BotRowStatus
  /** The row's dot: the bot's own turn only. */
  dot: BotRowStatus
  /** A folded row's glyph: its most urgent live workspace. */
  foldLive: ReturnType<typeof botFoldLiveStatus>
  /** Its home's and workers' workspace ids, whose sessions' usage-limit stops its line says. */
  workspaceIds: readonly string[]
  /** New Up next suggestions, counted apart from unread. */
  upNext?: number
  /** Its work that is someone else's: its line and Needs you count leave those agent rows out. */
  othersWork?: BotOthersWork
  /** What its line reads beside the home's agent rows: its Chat, its threads' links, its waits. */
  line: Omit<BotRowLineInput<never>, 'paused' | 'rows' | 'now' | 'startingSessionIds'>
  /** The first person asking for access, whom the Needs you line names. */
  askedForAccess?: string
  statusLine: string
  /** What it's for, cut to show the match and its matched words, when a search found it by that
   *  and not its name. */
  searchPurpose?: { text: string; ranges: readonly BotSearchRange[] }
  paused: boolean
  /** A server's bot: its computer, and that computer's word while it is down. */
  host?: { id: ExecutionHostId; label: string; word?: string }
}

/** What a group's row draws over its hidden home's row. */
export type MobileBotGroupRowFacts = {
  group: BotGroup
  members: readonly { id: string; name: string; avatar: MobileBotAvatarSource }[]
  dot: ReturnType<typeof botGroupStatusOf>
  /** A server's room: the computer it runs on, and that computer's word while it is down. */
  host?: { id: ExecutionHostId; label: string; word?: string }
}

/** What a bot's chat row draws: the shared tree's chat, and where its fold is kept. */
export type MobileBotChatRowFacts = {
  /** `hostBotsKey` of the bot's host, which the phone's chat folds are kept under. */
  hostKey: string
  botId: string
  chat: BotChatTreeChat
  foldable: boolean
  open: boolean
  trailing: BotSidebarChatTrailing | null
}

/** A chat's worker paging: "Show N more workers" for its next step, and "Show fewer" after a step. */
export type MobileBotChatPagingFacts = {
  /** `botChatFoldKey` of the chat, which its steps are kept under. */
  stepsKey: string
  steps: number
  paging: BotSidebarWorkerPaging | null
}

/** A worker's workspace under its chat: how deep it sits, what its worker is on, and its note. */
export type MobileBotChatLineFacts = {
  /** 1 under its chat; each child workspace one more. */
  depth: number
  title?: BotWorkerTitle
  /** The worker it stands for, whose own session a press opens, and the bot's computer. */
  opens?: { worker: BotChatTreeWorker; botHostId?: ExecutionHostId }
  note?: BotSidebarLineNote
}

/** A chat's worker with no workspace row of its own, such as a main-checkout or folder run. */
export type MobileBotChatWorkerFacts = {
  botName: string
  worker: BotChatTreeWorker
  title?: BotWorkerTitle
}

/** The bot's upload, else its generated face, as the desktop draws it. An older Knotport's mascot or emoji
 *  draws the face too. */
export function mobileBotAvatarSource(
  /** No id: a draft, which has no face or upload yet. */
  bot: Pick<Bot, 'name' | 'avatar'> & { id?: string }
): MobileBotAvatarSource {
  if (!bot.id) {
    return { kind: 'text', text: botInitial(bot.name) }
  }
  return bot.avatar && isUploadAvatar(bot.avatar)
    ? {
        kind: 'upload',
        botId: bot.id,
        avatar: bot.avatar,
        seed: botFaceSeed({ id: bot.id, avatar: bot.avatar })
      }
    : { kind: 'face', botId: bot.id, seed: botFaceSeed({ id: bot.id, avatar: bot.avatar }) }
}

// The desktop's words for a bot's state (its row's details card).
export function botStatusLine(status: BotRowStatus, paused: boolean, t: Translate): string {
  if (paused) {
    return t('bots.row.paused', 'Paused')
  }
  switch (status) {
    case 'working':
      return t('sidebar.cardSlot.working', 'Working')
    case 'permission':
      return t('workspace.activity.permission', 'Needs permission')
    case 'active':
    case 'inactive':
      return t('bots.row.idle', 'Idle')
  }
}
