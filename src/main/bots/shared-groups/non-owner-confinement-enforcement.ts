import { mkdir } from 'node:fs/promises'
import { isAbsolute, resolve } from 'node:path'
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

/** Sanitizes runtime/confinement errors into safe user-facing chat replies. */
export function formatSanitizedBotFailureReply(error: unknown): string {
  if (error instanceof UnsupportedConfinedBotAgentError) {
    return error.userMessage
  }
  const msg = error instanceof Error ? error.message : String(error ?? '')
  if (/usageLimitReached|rate.?limit|quota/i.test(msg)) {
    return "I couldn't reply right now because my model provider reached its usage limit."
  }
  if (/auth|unauthorized|sign.?in|credential|api.?key/i.test(msg)) {
    return "I couldn't reply right now because my model provider needs to be signed in again."
  }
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
