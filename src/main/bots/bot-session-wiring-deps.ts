import type { Bot } from '../../shared/bot-types'
import type { BotCodeWorkDefault } from '../../shared/bots/bot-code-work'
import type { AgentJournalMessageItem } from '../../shared/agent-session/journal/agent-session-journal-types'
import type { KnownPairedBotRoster } from './paired-bot-rosters'
import type { BotChatRow } from '../../shared/bots/bot-chat-row'
import type { BotLookAroundStore } from './bot-look-around-store'
import type { BotTurnNoteRead } from './bot-active-work'
import type {
  TurnEndedRows,
  TurnEndedVerdict
} from '../native-chat/agent-session-wire/structured-agent-session-turn-context'
import type { BotChatJournal } from './bot-turn-rows'
import type { BotRecentChatsSection } from './bot-recent-chats'
import type { BotController } from './bot-controller'
import type { BotWorkRecord } from './bot-work-record'
import type { Repo } from '../../shared/repository/repo-types'
import type { BotProjectRuntimeEnvStore } from './bot-project-runtime-env'
import type { BotMeterReadings } from './bot-turn-context'
import type { HarnessLiveModelCatalog } from '../../shared/harness/harness-model-capabilities'

/** A bot as the session host's wiring sees it. */
export type WiredBot = Bot

export type BotSessionWiringDeps = {
  /** The host's bots, and its projects, which bots link for skills. */
  store: () => {
    getBots?: () => readonly Bot[]
    getFolderWorkspace?: (id: string) => { folderPath: string } | undefined
    getRepos: () => readonly Repo[]
    getSettings?: () => BotCodeWorkDefault
  } & BotProjectRuntimeEnvStore
  /** First-run setup's end, and each bot's MEMORY.md as Knotport last recorded it. */
  bots: Pick<BotController, 'endFirstRun' | 'memory'>
  /** The bot's chats as a turn end reads them. */
  chats: BotChatJournal
  /** Which worker a turn's conversation handed its work to; told each message that starts a turn,
   *  whole, so the item mail it carries is that turn's too. */
  work: Pick<BotWorkRecord, 'turnNote' | 'turnEnded'> & {
    handedOver: (sessionId: string, message: AgentJournalMessageItem) => void
  }
  lookAround: Pick<BotLookAroundStore, 'botOfLook' | 'botOfTidyUp' | 'lookTurnIsQuiet'>
  /** A turn ended: one that worked on another bot's request and left it unanswered tells that bot. */
  requestTurnEnded?: (sessionId: string, turnId: string, ended?: TurnEndedVerdict) => void
  /** A chat's turn ended, with its rows: compaction resets its notes; an owner turn gets its self-check. */
  turnEndedRows?: (
    sessionId: string,
    turnId: string,
    readItems: (since: number | null) => Promise<TurnEndedRows>
  ) => void
  /** A turn's reply is final, before work it started finishes: a group member's goes to its room. */
  turnReplied: (sessionId: string, turnId: string) => void
  /** The bots the host holds when this is installed; none when it has no store yet. */
  botsAtInstall?: readonly Bot[]
  /** What the bot's other chats did lately, as a turn of this chat may hear of it. */
  recentChats?: (botId: string, sessionId: string) => Promise<BotRecentChatsSection | null>
  /** The notes a chat's turn carries on its items: its Needs you, idle items, and questions left unanswered. */
  unansweredQuestionNote?: BotTurnNoteRead
  /** A bot's chats on this host, each with whether it takes mail, as `sessionId` asks. */
  botChats?: (bot: Bot, sessionId: string) => Promise<readonly BotChatRow[]>
  /** The bots on these paired servers as last read, without waiting on the network. */
  pairedBotRosters?: (servers: ReadonlySet<string>) => Promise<readonly KnownPairedBotRoster[]>
  /** A paired computer's name while it is connected; null otherwise. */
  clientName?: (installationId: string) => string | null
  /** The Live Resource Meter's host readings for a chat; null where the chat gets no meter. */
  meterReadings?: (sessionId: string) => Promise<BotMeterReadings | null>
  /** Whether this chat is its owner's alone, so its turns may hear of the owner's checkouts. */
  ownerOnlyChat?: (sessionId: string) => boolean
  /** The newest saved model listing of an agent, read without waiting on its provider. */
  liveModelCatalog?: (agent: string) => HarnessLiveModelCatalog | null
  /** Moves saved values an older Knotport left behind out of reach; a launch waits for it. */
  scrubToolSecrets?: (bot: Bot) => Promise<void>
}
