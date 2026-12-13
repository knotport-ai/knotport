/** Injected session identity resolves the orchestration caller without guessing a terminal. Valid only on the same host/user: refuse claims across SSH, pairing or WSL, and omit it from SSH passthrough. */
import { KNOTPORT_SESSION_ADDRESS_PREFIX } from '../../identity/knotport-session-address-prefix'
import { isStructuredWorkerHandle } from '../../../orchestration/workers/structured-worker-handle'
import { KNOTPORT_STRUCTURED_SESSION_ENV } from '../../../agent-launch/environment/structured-session-marker'
import {
  RUNTIME_SOURCE_ID_ENV,
  RUNTIME_SOURCE_INCARNATION_ENV,
  RUNTIME_SOURCE_PROFILE_PATH_ENV
} from '../../../remote-runtime/host-catalog/runtime-source-env'
import {
  AGENT_CAPABILITY_TOKEN_ENV,
  AGENT_RPC_ENDPOINT_ENV
} from '../../../security/agent-capability-env'

export const KNOTPORT_AGENT_SESSION_ID_ENV = 'KNOTPORT_AGENT_SESSION_ID'

/** The reservation token distinguishes its live child from a process that reused the PID. */
export const KNOTPORT_AGENT_SESSION_SPAWN_TOKEN_ENV = 'KNOTPORT_AGENT_SESSION_SPAWN_TOKEN'

/** Set per session by a tool process several chats share, which can't carry any one chat's identity:
 *  Knotport's CLI trades it with this host for that session's identity once per command. */
export const KNOTPORT_AGENT_SESSION_TOOL_TOKEN_ENV = 'KNOTPORT_AGENT_SESSION_TOOL_TOKEN'

/** Set on a shared ACP server process whose tools read their per-session token from disk. */
export const KNOTPORT_SHARED_TOOL_PROCESS_PROVIDER_ENV = 'KNOTPORT_SHARED_TOOL_PROCESS_PROVIDER'

/** Where Knotport publishes each session of a shared tool process: the variable that names the tool's
 *  session, the process's home (and its default) and the folder under it. A bot's file says so, so
 *  Knotport's CLI refuses a bot's tool whose token never arrived instead of running it as the owner. */
export const SHARED_TOOL_PROCESS_SESSION_FILES = [
  {
    provider: 'hermes',
    // A delegated subagent and the rest of a compressed turn get a new session id; the chat id stays.
    sessionIdEnvs: ['HERMES_SESSION_ID', 'HERMES_SESSION_CHAT_ID'],
    homeEnv: 'HERMES_HOME',
    defaultHome: '.hermes',
    dir: 'knotport-sessions',
    readsTokenFromFile: false
  },
  {
    provider: 'antigravity',
    // Shared `agy acp` exports these to every tool shell without a plugin.
    sessionIdEnvs: ['ANTIGRAVITY_CONVERSATION_ID'],
    homeEnv: 'ANTIGRAVITY_APP_DATA_DIR',
    defaultHome: '.gemini/antigravity-cli',
    dir: 'knotport-sessions',
    readsTokenFromFile: true
  }
] as const
/** The session ids Knotport writes and reads as file names. */
export const SHARED_TOOL_PROCESS_SESSION_ID_PATTERN = '[A-Za-z0-9_-][A-Za-z0-9_.-]{0,199}'
/** Set in a bot session's published file; never an environment name, so it is never injected. */
export const SHARED_TOOL_PROCESS_BOT_FIELD = 'knotportBot'
/** Runtime instance owner stamp in a published file; never injected into tool shells. */
export const SHARED_TOOL_PROCESS_INSTANCE_FIELD = 'knotportRuntimeInstance'

/** Identifies the Knotport profile/instance owning a shared tool process's session directory.
 *  Survives main-process restarts of the same profile while isolating distinct instances. */
export function sharedToolProcessInstanceKey(
  env: Readonly<Record<string, string | undefined>>
): string | null {
  const value =
    env[RUNTIME_SOURCE_ID_ENV]?.trim() ||
    env[RUNTIME_SOURCE_PROFILE_PATH_ENV]?.trim() ||
    env.KNOTPORT_USER_DATA_PATH?.trim()
  return value ? value : null
}

/** Per-process runtime instance id written to published files to verify ownership before unlinking. */
export function sharedToolProcessRuntimeInstanceId(
  env: Readonly<Record<string, string | undefined>>
): string | null {
  const value =
    env[RUNTIME_SOURCE_INCARNATION_ENV]?.trim() ||
    env[RUNTIME_SOURCE_ID_ENV]?.trim() ||
    env[RUNTIME_SOURCE_PROFILE_PATH_ENV]?.trim() ||
    env.KNOTPORT_USER_DATA_PATH?.trim()
  return value ? value : null
}

/** A bot run's key to Knotport's bot tool relay; the host names the calling bot by it, never by the session id. */
export const BOT_TOOLS_TOKEN_ENV = 'KNOTPORT_BOT_TOOLS_TOKEN'

/** A non-bot session's key to the relay for its host's MCP servers; it names no bot. */
export const MCP_TOKEN_ENV = 'KNOTPORT_MCP_TOKEN'

/** Which runtime the `knotport` CLI targets; an inherited one points a child's CLI at another Knotport. */
export const REMOTE_RUNTIME_SELECTOR_ENV_KEYS = [
  'KNOTPORT_ENVIRONMENT',
  'KNOTPORT_PAIRING_CODE',
  'KNOTPORT_REMOTE_PAIRING'
] as const

/** The names that route Knotport's CLI, as the seal sets them; a shared process's tools need them too,
 *  and one the seal left unset must not keep the value of whoever started the shared process. */
export const SHARED_TOOL_PROCESS_CLI_ENV: readonly string[] = [
  KNOTPORT_STRUCTURED_SESSION_ENV,
  'KNOTPORT_USER_DATA_PATH',
  'KNOTPORT_CLI_COMMAND',
  ...REMOTE_RUNTIME_SELECTOR_ENV_KEYS,
  RUNTIME_SOURCE_ID_ENV,
  RUNTIME_SOURCE_INCARNATION_ENV,
  RUNTIME_SOURCE_PROFILE_PATH_ENV
]

/** What names the calling chat or bot: a process other chats share must never carry one chat's. */
export const CALLER_IDENTITY_ENV: readonly string[] = [
  KNOTPORT_AGENT_SESSION_ID_ENV,
  'KNOTPORT_TERMINAL_HANDLE',
  BOT_TOOLS_TOKEN_ENV,
  MCP_TOKEN_ENV
]

/** Per-session Agent Broker auth pair: must move together and never leak onto a shared server process. */
export const AGENT_BROKER_SESSION_ENV: readonly string[] = [
  AGENT_CAPABILITY_TOKEN_ENV,
  AGENT_RPC_ENDPOINT_ENV
]

export function readInjectedBotToken(
  env: Readonly<Record<string, string | undefined>> = process.env
): string | undefined {
  const value = env[BOT_TOOLS_TOKEN_ENV]?.trim()
  return value ? value : undefined
}

export function readInjectedAgentSessionId(
  env: Readonly<Record<string, string | undefined>> = process.env
): string | undefined {
  const value = env[KNOTPORT_AGENT_SESSION_ID_ENV]?.trim()
  return value ? value : undefined
}

/** Match the resolved host mailbox address: workers retain their minted handle; other sessions use knotport_session_id:<id>. The CLI cannot call the host resolver. */
export function injectedSessionAddress(
  env: Readonly<Record<string, string | undefined>> = process.env
): string | undefined {
  const sessionId = readInjectedAgentSessionId(env)
  if (!sessionId) {
    return undefined
  }
  const ownHandle = env.KNOTPORT_TERMINAL_HANDLE
  return isStructuredWorkerHandle(ownHandle)
    ? ownHandle
    : `${KNOTPORT_SESSION_ADDRESS_PREFIX}${sessionId}`
}
