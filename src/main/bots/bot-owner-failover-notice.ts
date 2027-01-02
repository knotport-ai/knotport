// Owner-only notices about a bot's turns in shared conversations and Private Mode chats: a provider
// failover, or a reply that failed where the requester read only that no reply came. They go into
// the bot's Home chat, which only its owner reads; nothing about them is uploaded or fanned out.
import { sanitizeChatDisplayTitle } from '../../shared/agent-status/presentation/internal-turn-xml'
import type { Bot } from '../../shared/bot-types'
import { FAILOVER_CAUSE_WORDS } from '../../shared/bots/provider-failover'
import {
  botTurnFailureCause,
  botTurnFailureEvidence
} from '../providers/failover/bot-turn-failure-classification'
import { writeFailoverNote } from '../providers/failover/session-failover-actions'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
import { requireStructuredHost } from './bot-structured-host'
import { ModelPolicyConfinementError } from './shared-groups/non-owner-confinement-enforcement'
import type { BotTurnFailoverSwitch } from './bot-turn-failover'
import {
  BotReplyWithheldError,
  type ReplyWithheldReason
} from './shared-groups/shared-group-bot-reply-publication'
import type {
  BotProviderSwitchNotice,
  BotTurnFailureNotice,
  SharedGroupBotRunnerDeps
} from './shared-groups/shared-group-bot-runner-types'

const CONFINED_AGENT_NAMES = 'Claude, Codex, Antigravity or OpenAI Dots'

type OwnerNotice = { id: string; text: string; tone: 'notice' | 'warning' }

/** What the notices need from their runner: the runtime and bots it serves now. */
export type OwnerNoticeDeps = {
  getRuntime?: () => KnotportRuntimeService | null
  listBots: () => readonly Bot[]
  /** False once the runner serves another account or service: a late notice is dropped. */
  isCurrent: () => boolean
  onError: (error: unknown) => void
}

/** The conversation as the owner's note names it; a title stays out when it cannot be shown. */
export function sharedConversationWords(
  kind: 'group' | 'direct' | undefined,
  title: string | undefined
): string {
  const name = sanitizeChatDisplayTitle(title)
  if (kind === 'direct') {
    // The context names a direct message after its peer, or by the placeholder when unknown.
    return name && name !== 'Direct message'
      ? `the direct message with ${name}`
      : 'a direct message'
  }
  if (kind === 'group') {
    return name ? `the group chat "${name}"` : 'a group chat'
  }
  return 'a shared conversation'
}

/** "Switched to Codex (Claude reached its usage limit) in the group chat "Design"." */
export function providerSwitchOwnerNotice(info: BotProviderSwitchNotice): string {
  return `${info.notice} in ${sharedConversationWords(info.conversationKind, info.conversationTitle)}.`
}

/** ": the model provider <words>", or nothing when the failure names no provider cause. */
function turnFailureWhy(error: unknown): string {
  if (error instanceof ModelPolicyConfinementError) {
    return `: its model policy there allows no agent that keeps replies to other people sandboxed (${CONFINED_AGENT_NAMES})`
  }
  const cause = botTurnFailureCause(botTurnFailureEvidence(error))
  return cause ? `: the model provider ${FAILOVER_CAUSE_WORDS[cause.kind]}` : ''
}

const WITHHELD_WHY: Record<ReplyWithheldReason, string> = {
  profile_changed:
    'what your profile shares with the other person changed while the bot was writing',
  profile_unverified: 'Knotport could not check what your profile shares with the other person'
}

/** Why a reply failed, as the owner may read it; the requester read only that no reply came. */
export function turnFailureOwnerNotice(info: BotTurnFailureNotice): string {
  const where = sharedConversationWords(info.conversationKind, info.conversationTitle)
  if (info.error instanceof BotReplyWithheldError) {
    return `The bot finished its reply in ${where}, but it was not sent: ${WITHHELD_WHY[info.error.reason]}. Nobody there has seen it. Any other work the bot did is kept, so to retry, mention the bot there again and ask only for the reply.`
  }
  return `Could not reply in ${where}${turnFailureWhy(info.error)}. The requester saw only that no reply came.`
}

/** Writes a note only the owner reads, into the bot's Home chat; false when the bot has none yet. */
export async function writeBotOwnerNotice(
  runtime: Pick<KnotportRuntimeService, 'ensureStructuredAgentSessionHost'>,
  bot: Pick<Bot, 'chatSessionId'>,
  note: OwnerNotice
): Promise<boolean> {
  const sessionId = bot.chatSessionId
  if (!sessionId) {
    return false
  }
  const host = await requireStructuredHost(runtime).catch(() => null)
  if (!host?.deps.store.getRecord(sessionId)) {
    return false
  }
  await writeFailoverNote(host, sessionId, note.id, note.text, note.tone)
  return true
}

/** Writes `note` for the bot `botId` names, while the runner still serves its runtime and account;
 *  resolves true once it is written. */
function ownerNoticeWriter(
  deps: OwnerNoticeDeps
): (botId: string, note: OwnerNotice) => Promise<boolean> {
  return async (botId, note) => {
    const runtime = deps.getRuntime?.() ?? null
    const bot = deps.listBots().find((candidate) => candidate.id === botId)
    if (!runtime || !bot || !deps.isCurrent()) {
      return false
    }
    try {
      return await writeBotOwnerNotice(runtime, bot, note)
    } catch (error) {
      deps.onError(error)
      return false
    }
  }
}

/** The shared-conversation runner's two owner notices; each goes to the bot's Home chat on this
 *  device and nowhere else. */
export function botOwnerNoticeHandlers(
  deps: OwnerNoticeDeps
): Pick<SharedGroupBotRunnerDeps, 'onProviderSwitched' | 'onTurnFailed'> {
  const write = ownerNoticeWriter(deps)
  return {
    onProviderSwitched: (info) => {
      void write(info.botId, {
        id: `shared-provider-failover:${Date.now()}:${info.conversationId}:${info.toAgent}`,
        text: providerSwitchOwnerNotice(info),
        tone: 'notice'
      })
    },
    onTurnFailed: (info) =>
      write(info.botId, {
        id: `shared-turn-failed:${Date.now()}:${info.conversationId}`,
        text: turnFailureOwnerNotice(info),
        tone: 'warning'
      })
  }
}

/** The Private Mode runner's two owner notices: the peer saw the bot working on, or saw no reply. */
export function privateModeOwnerNoticeHandlers(deps: OwnerNoticeDeps): {
  onProviderSwitched: (info: BotTurnFailoverSwitch & { botId: string }) => void
  onTurnFailed: (info: { botId: string; error: unknown }) => Promise<boolean>
} {
  const write = ownerNoticeWriter(deps)
  return {
    onProviderSwitched: (info) => {
      void write(info.botId, {
        id: `private-provider-failover:${Date.now()}:${info.toAgent}`,
        text: `${info.notice} in a Private Mode chat.`,
        tone: 'notice'
      })
    },
    onTurnFailed: (info) =>
      write(info.botId, {
        id: `private-turn-failed:${Date.now()}:${info.botId}`,
        text: `Could not reply in a Private Mode chat${turnFailureWhy(info.error)}. The requester saw only that no reply came.`,
        tone: 'warning'
      })
  }
}
