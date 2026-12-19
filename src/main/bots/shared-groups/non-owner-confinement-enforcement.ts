import { mkdir } from 'node:fs/promises'
import { isAbsolute, resolve } from 'node:path'
import {
  botTurnFailureCause,
  botTurnFailureEvidence
} from '../../providers/failover/bot-turn-failure-classification'
import type { Bot } from '../../../shared/bot-types'
import {
  planBotTurnModels,
  type BotConversationModelPolicy,
  type BotTurnModelPlan
} from '../../../shared/bots/bot-model-chain'
import type { ResolvedTurnToolPolicy } from './non-owner-tool-policy'

export const CONFINED_BOT_AGENT_BACKENDS: ReadonlySet<string> = new Set([
  'claude',
  'codex',
  'antigravity',
  'openai-dots'
])

/** Returns true when a turn policy restricts any host capability (shell, local files, or MCP). */
export function isConfinedTurnPolicy(
  policy: ResolvedTurnToolPolicy | null | undefined
): policy is ResolvedTurnToolPolicy {
  if (!policy) {
    return false
  }
  return (
    policy.confined === true ||
    !policy.isOwnerRequest ||
    !policy.allowShellExec ||
    !policy.allowLocalFileRead ||
    !policy.allowLocalFileWrite ||
    !policy.allowMcpServers
  )
}

/** Whether `agent` enforces hard process-level tool disallowing, zero MCP, and sandboxed cwd. */
export function supportsHardConfinedBotAgent(agent: string): boolean {
  return CONFINED_BOT_AGENT_BACKENDS.has(agent)
}

export class UnsupportedConfinedBotAgentError extends Error {
  readonly code = 'CONFINED_AGENT_UNSUPPORTED'
  readonly agent: string
  readonly userMessage: string

  constructor(agent: string) {
    const userMessage = `I can't answer non-owner mentions while this Bot is using the "${agent}" backend because it cannot enforce process-level sandbox and tool isolation. Ask the Bot owner to switch it to Claude, Codex, Antigravity, or OpenAI Dots.`
    super(`Refused confined non-owner turn on unsupported agent backend "${agent}": ${userMessage}`)
    this.name = 'UnsupportedConfinedBotAgentError'
    this.agent = agent
    this.userMessage = userMessage
  }
}

/** A conversation's model policy leaves no agent that enforces a confined turn's isolation. The
 *  requester reads only that no reply came; the owner reads why, on their own computer. */
export class ModelPolicyConfinementError extends Error {
  readonly code = 'MODEL_POLICY_CONFINED'

  constructor() {
    super("The conversation's model policy leaves no agent for a confined turn.")
    this.name = 'ModelPolicyConfinementError'
  }
}

/** Where a shared conversation's turn starts and where it may move: the owner's local policy for
 *  the conversation (read on this computer; members never see it), inside the turn's
 *  confinement, which no pin or allowed list ever widens. */
export function sharedTurnModelPlan(
  bot: Pick<Bot, 'id' | 'agent' | 'launch' | 'fallbacks'>,
  turnPolicy: ResolvedTurnToolPolicy | null | undefined,
  conversationId?: string,
  readModelPolicy?: (botId: string, conversationId: string) => BotConversationModelPolicy | null
): BotTurnModelPlan {
  const planned = planBotTurnModels(
    bot,
    conversationId === undefined ? null : readModelPolicy?.(bot.id, conversationId),
    isConfinedTurnPolicy(turnPolicy) ? supportsHardConfinedBotAgent : undefined
  )
  if (!planned.ok) {
    throw new ModelPolicyConfinementError()
  }
  return planned.plan
}

/** Fail closed for any local CLI agent backend that cannot hard-enforce non-owner confinement. */
export function assertConfinedBotAgentSupported(
  agent: string,
  policy?: ResolvedTurnToolPolicy | null
): void {
  if (policy !== undefined && !isConfinedTurnPolicy(policy)) {
    return
  }
  if (!supportsHardConfinedBotAgent(agent)) {
    throw new UnsupportedConfinedBotAgentError(agent)
  }
}

/** Ensures the per-conversation isolated sandbox directory exists with owner-only permissions. */
export async function ensureConfinedSandboxCwd(policy: ResolvedTurnToolPolicy): Promise<string> {
  const dir = resolve(policy.cwd)
  if (!isAbsolute(dir)) {
    throw new Error('Confined sandbox cwd must be an absolute path.')
  }
  await mkdir(dir, { recursive: true, mode: 0o700 })
  return dir
}

/** Resolves and validates confinement before spawning a structured agent session (fail closed). */
export function resolveLaunchConfinementPolicy(
  sessionId: string,
  agent: string,
  policy: ResolvedTurnToolPolicy | null | undefined
): ResolvedTurnToolPolicy | null {
  const confinedPolicy = isConfinedTurnPolicy(policy) ? policy : null
  if (!confinedPolicy && sessionId.includes('-confined-')) {
    throw new Error(
      `Refused launch for confined session "${sessionId}": confinement policy missing.`
    )
  }
  if (confinedPolicy) {
    assertConfinedBotAgentSupported(agent, confinedPolicy)
  }
  return confinedPolicy
}

/** Whom a failure reply is for: the bot's owner may read why; anyone else reads only that it failed. */
export type BotFailureReplyAudience = 'owner' | 'member'

/** The one reply anyone but the owner reads: no quota, sign-in state or provider ever shows. */
export const MEMBER_BOT_FAILURE_REPLY = "I couldn't reply right now. My owner has been notified."

/** Sanitizes runtime/confinement errors into safe user-facing chat replies. A confinement refusal
 *  keeps its own words, written for the requester; every other failure tells the owner its cause
 *  (never a provider's name or words) and tells anyone else only that no reply came. */
export function formatSanitizedBotFailureReply(
  error: unknown,
  audience: BotFailureReplyAudience = 'member'
): string {
  if (error instanceof UnsupportedConfinedBotAgentError) {
    return error.userMessage
  }
  if (audience !== 'owner') {
    return MEMBER_BOT_FAILURE_REPLY
  }
  if (error instanceof ModelPolicyConfinementError) {
    return "I couldn't reply because this conversation's model policy allows no model that can run under its restrictions. Change it in the conversation's member settings."
  }
  switch (botTurnFailureCause(botTurnFailureEvidence(error))?.kind) {
    case 'quota':
      return "I couldn't reply right now because my model provider reached its usage limit."
    case 'throttle':
      return "I couldn't reply right now because my model provider is rate limiting requests. Please try again in a few minutes."
    case 'auth':
      return "I couldn't reply right now because my model provider needs to be signed in again."
    case 'start-failed':
      return "I couldn't start my model provider right now. Please check my Bot settings."
    case 'transient':
      return "I couldn't reply right now because my model provider was unavailable. Please try again."
    case undefined:
      break
  }
  const msg = error instanceof Error ? error.message : String(error ?? '')
  if (/session unavailable|host unavailable|closed before replying/i.test(msg)) {
    return "I couldn't start my runtime session right now. Please try again."
  }
  return "I couldn't complete this reply right now. Please check my Bot settings or try again."
}

/** Enforces non-owner confinement and records sandbox policy when starting a Bot session. */
export async function applyBotSessionStartConfinement(
  agent: string,
  sessionId: string,
  input: {
    confined?: boolean
    turnPolicy?: ResolvedTurnToolPolicy
    openAiDotsLaunch?: { confined?: boolean }
  },
  runtime?: {
    setSessionConfinementPolicy?: (sessionId: string, policy: ResolvedTurnToolPolicy) => void
  }
): Promise<boolean> {
  const confinedPolicy = isConfinedTurnPolicy(input.turnPolicy) ? input.turnPolicy : null
  const isConfined =
    confinedPolicy !== null || input.confined === true || input.openAiDotsLaunch?.confined === true
  if (isConfined) {
    assertConfinedBotAgentSupported(agent)
    if (confinedPolicy) {
      await ensureConfinedSandboxCwd(confinedPolicy)
      runtime?.setSessionConfinementPolicy?.(sessionId, confinedPolicy)
    }
  }
  return isConfined
}
