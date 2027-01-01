import type { BotCodeWork, BotWorkersIntro } from './bots/bot-code-work'
import type { BotGroupSpeaking } from './bots/bot-group-speaking'

/** Settings › Bots. */
export type BotsGlobalSettings = {
  /**
   * Bots (Settings › Bots), on unless turned off. Off hides every bot surface and skips bot runs; bot folders stay on disk.
   * The first-bot card's Skip turns this off too, so Enable bots is the one switch that brings them back.
   */
  botsEnabled?: boolean
  /** Use worker agents: who does longer work for every bot without its own answer; workers unless set. */
  botCodeWork?: BotCodeWork
  /** The one-time card that a bot started a worker: owed (`due`) or answered (`told`). */
  botWorkersIntro?: BotWorkersIntro
  /** Agents in conversations: when agents speak in a group made from now on. */
  botGroupSpeaking?: BotGroupSpeaking
  /** New Home Chat starts without asking, once the owner ticked Don't ask again. */
  skipNewHomeChatConfirm?: boolean
  /** Remove access (Share dialog and People panel) removes without asking, once the owner ticked Don't ask again. */
  skipRemoveAccessConfirm?: boolean
  /** Archive inactive chats: a bot's side chats idle this many days move to History › Archived; 0 is
   *  Off. One of `BOT_CHAT_AUTO_ARCHIVE_DAY_CHOICES`; 7 unless set. */
  botChatAutoArchiveDays?: number
}
