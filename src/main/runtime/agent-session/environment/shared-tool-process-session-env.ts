// What a tool process several chats share gives one session's tools in place of a chat's own seal.
import {
  AGENT_BROKER_SESSION_ENV,
  BOT_TOOLS_TOKEN_ENV,
  CALLER_IDENTITY_ENV,
  KNOTPORT_AGENT_SESSION_ID_ENV,
  KNOTPORT_AGENT_SESSION_TOOL_TOKEN_ENV,
  SHARED_TOOL_PROCESS_CLI_ENV
} from '../../../../shared/agent-session/lifecycle/launch/agent-session-caller-env'
import {
  AGENT_CAPABILITY_TOKEN_ENV,
  AGENT_RPC_ENDPOINT_ENV
} from '../../../../shared/security/agent-capability-env'
import { botToolRelay } from '../../../bots/tool-relay/bot-tool-relay'
import {
  issueSessionCapabilityToken,
  verifySessionCapabilityToken
} from '../../../security/session-capability-token'
import { getActiveAgentBrokerEndpoint } from '../../rpc/server/runtime-rpc-agent-broker'

const CAPABILITY_REFRESH_WINDOW_MS = 5 * 60 * 1000

/** Every name `sharedToolProcessSessionEnv` writes to a session's published tool env file. */
export const SHARED_TOOL_PROCESS_SESSION_ENV_NAMES: readonly string[] = [
  ...SHARED_TOOL_PROCESS_CLI_ENV,
  ...CALLER_IDENTITY_ENV,
  ...AGENT_BROKER_SESSION_ENV,
  KNOTPORT_AGENT_SESSION_TOOL_TOKEN_ENV
]

/** Hands a session's tool environment to the shared process, by the provider's own session id;
 *  resolves to its withdrawal. */
export type PublishSharedToolProcessSessionEnv = (input: {
  /** The launch's sealed environment (the agent's home, for one). */
  env: Readonly<Record<string, string>>
  providerSessionId: string
  /** `null` unsets a name the shared process inherited. */
  values: Readonly<Record<string, string | null>>
  /** False once the child ended: a write still waiting must not land. */
  live: () => boolean
  /** A bot's session, whose limits its tools must carry: rejects unless they will reach them. */
  mustReach: boolean
  /** The launched program's version, when known. */
  agentVersion?: string
}) => Promise<() => Promise<void>>

/** A sealed child's caller identity, and the environment a shared process gives that session's
 *  tools instead: this app's CLI, the token Knotport trades for the identity, its broker capability
 *  token + endpoint (for mode-0600 per-session auth), and the shared-process identity unset. */
export function sharedToolProcessSessionEnv(
  sealed: Readonly<Record<string, string>>,
  token: string
): { caller: Record<string, string>; tools: Record<string, string | null> } {
  const caller = Object.fromEntries(
    [...CALLER_IDENTITY_ENV, ...AGENT_BROKER_SESSION_ENV].flatMap((key) =>
      sealed[key] === undefined ? [] : [[key, sealed[key]]]
    )
  )
  return {
    caller,
    tools: {
      ...Object.fromEntries(SHARED_TOOL_PROCESS_CLI_ENV.map((key) => [key, sealed[key] ?? null])),
      ...Object.fromEntries(CALLER_IDENTITY_ENV.map((key) => [key, null])),
      ...Object.fromEntries(AGENT_BROKER_SESSION_ENV.map((key) => [key, sealed[key] ?? null])),
      [KNOTPORT_AGENT_SESSION_TOOL_TOKEN_ENV]: token
    }
  }
}

/** A kept relay's token authenticates its tools. Only the host's current sealed launch can renew RPC access. */
export function reattachedBrokerEnv(
  chatKey: string,
  sealed: Readonly<Record<string, string>>
): Record<string, string> {
  const env = { ...sealed }
  const verified = verifySessionCapabilityToken(env[AGENT_CAPABILITY_TOKEN_ENV])
  const grant = env[BOT_TOOLS_TOKEN_ENV]
  if (
    verified.ok &&
    verified.payload.sessionId === chatKey &&
    env[KNOTPORT_AGENT_SESSION_ID_ENV] === chatKey &&
    (grant
      ? botToolRelay.botOf(grant) === verified.payload.botId
      : verified.payload.sessionToolsOnly)
  ) {
    env[AGENT_CAPABILITY_TOKEN_ENV] = issueSessionCapabilityToken({
      ...verified.payload,
      ttlMs: Math.max(1, verified.payload.expiresAt - Date.now())
    }).token
  } else {
    delete env[AGENT_CAPABILITY_TOKEN_ENV]
    delete env[AGENT_RPC_ENDPOINT_ENV]
  }
  return env
}

/** Refresh a verified capability within its signed scope. */
export function refreshBrokerAuthInCaller(
  caller: Record<string, string>,
  sealed?: Readonly<Record<string, string>>,
  trackedTokenIds?: Set<string>
): void {
  const botToken = caller[BOT_TOOLS_TOKEN_ENV]?.trim() || sealed?.[BOT_TOOLS_TOKEN_ENV]?.trim()
  const botId = botToken ? botToolRelay.botOf(botToken) : null
  const sessionId =
    caller[KNOTPORT_AGENT_SESSION_ID_ENV]?.trim() || sealed?.[KNOTPORT_AGENT_SESSION_ID_ENV]?.trim()
  if (!botId || !sessionId) {
    return
  }
  const now = Date.now()
  const isFresh = (token: string | undefined) => {
    const verified = verifySessionCapabilityToken(token)
    return verified.ok &&
      verified.payload.botId === botId &&
      verified.payload.sessionId === sessionId &&
      verified.payload.expiresAt - now > CAPABILITY_REFRESH_WINDOW_MS
      ? verified.payload
      : null
  }
  const currentPayload = isFresh(caller[AGENT_CAPABILITY_TOKEN_ENV]?.trim())
  if (currentPayload) {
    trackedTokenIds?.add(currentPayload.tokenId)
  } else {
    const sealedToken = sealed?.[AGENT_CAPABILITY_TOKEN_ENV]?.trim()
    const sealedPayload = isFresh(sealedToken)
    if (sealedToken && sealedPayload) {
      caller[AGENT_CAPABILITY_TOKEN_ENV] = sealedToken
      trackedTokenIds?.add(sealedPayload.tokenId)
    } else {
      const previous = verifySessionCapabilityToken(
        sealedToken ?? caller[AGENT_CAPABILITY_TOKEN_ENV]
      )
      if (
        !previous.ok ||
        previous.payload.sessionId !== sessionId ||
        previous.payload.botId !== botId
      ) {
        delete caller[AGENT_CAPABILITY_TOKEN_ENV]
        delete caller[AGENT_RPC_ENDPOINT_ENV]
        return
      }
      const minted = issueSessionCapabilityToken(previous.payload)
      caller[AGENT_CAPABILITY_TOKEN_ENV] = minted.token
      trackedTokenIds?.add(minted.payload.tokenId)
    }
  }
  const liveEndpoint =
    getActiveAgentBrokerEndpoint() ??
    sealed?.[AGENT_RPC_ENDPOINT_ENV]?.trim() ??
    caller[AGENT_RPC_ENDPOINT_ENV]?.trim()
  if (liveEndpoint) {
    caller[AGENT_RPC_ENDPOINT_ENV] = liveEndpoint
  } else {
    delete caller[AGENT_RPC_ENDPOINT_ENV]
  }
}
