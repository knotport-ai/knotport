// What a bot's Codex chat adds to a structured launch.
import type { ReadOnlySessionMode } from '../../../bots/bot-look-around-policy'

export type CodexBotLaunchOptions = {
  /** Given to a new thread only: a resumed one keeps those it started with. */
  developerInstructions?: string
  /** A bot's look-around or tidy-up: the host answers its approvals by this mode. */
  readOnly?: ReadOnlySessionMode
  /** Non-owner / UCP confined session. */
  confined?: true
  /** Present for a session held to someone else that keeps its tools: the folder it may write in without
   *  asking, or null. Read at each turn. */
  conversationEditFolder?: () => string | null
  /** Likewise its folder while the owner trusts who is asking to have ordinary commands run, or null. */
  trustedCommandFolder?: () => string | null
  /** Keep the thread out of Codex's persisted history and conversation list (a bot's tidy-up). */
  ephemeral?: true
  /** Read-only sessions' config: MCP servers, plugins and web search off. */
  threadConfig?: Record<string, unknown>
  /** The bot's linked-skills folder, an extra root Codex rereads as Knotport updates it;
   *  developerInstructions says how to use its skills. */
  linkedSkillsRoot?: string
  /** Codex turned the roots down, so the bot's turns list the skills, with paths, instead. */
  linkedSkillsRefused?: () => void
}
