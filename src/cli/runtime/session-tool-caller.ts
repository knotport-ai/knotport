import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import {
  AGENT_BROKER_SESSION_ENV,
  CALLER_IDENTITY_ENV,
  KNOTPORT_AGENT_SESSION_TOOL_TOKEN_ENV,
  KNOTPORT_SHARED_TOOL_PROCESS_PROVIDER_ENV,
  SHARED_TOOL_PROCESS_BOT_FIELD,
  SHARED_TOOL_PROCESS_CLI_ENV,
  SHARED_TOOL_PROCESS_SESSION_FILES,
  SHARED_TOOL_PROCESS_SESSION_ID_PATTERN
} from '../../shared/agent-session/lifecycle/launch/agent-session-caller-env'
import type { RuntimeClient } from './client'
import { resolveHermesActiveProfileHome } from '../../shared/hermes/hermes-active-profile-home'
import { RuntimeClientError } from './connection/types'
import { readRequiredSharedProviderSession } from './session-tool-caller-file'

const SESSION_ID_RE = new RegExp(`^${SHARED_TOOL_PROCESS_SESSION_ID_PATTERN}$`)

/** This host's answer for a token: `{ env }`, the session's identity, or `{ env: null }`. */
export async function tradeSessionToolToken(
  client: Pick<RuntimeClient, 'call'>,
  token: string
): Promise<unknown> {
  return (await client.call('agentSession.toolCaller', { token }, { timeoutMs: 10_000 })).result
}

type PublishedSessionEntry = {
  record: Record<string, unknown>
}

/** Reads published session files for providers whose plugin passes the token in env (e.g. Hermes). */
async function readPluginPublishedSessions(
  env: NodeJS.ProcessEnv
): Promise<PublishedSessionEntry[]> {
  const entries: PublishedSessionEntry[] = []
  for (const place of SHARED_TOOL_PROCESS_SESSION_FILES) {
    if (place.readsTokenFromFile) {
      continue
    }
    const given = env[place.homeEnv]?.trim() || join(homedir(), ...place.defaultHome.split('/'))
    // Hermes root homes run their active profile, where Knotport published the session.
    const homes =
      place.homeEnv === 'HERMES_HOME'
        ? [...new Set([given, await resolveHermesActiveProfileHome(given)])]
        : [given]
    for (const name of place.sessionIdEnvs) {
      const sessionId = env[name]?.trim()
      if (!sessionId || !SESSION_ID_RE.test(sessionId)) {
        continue
      }
      for (const home of homes) {
        const file = await readFile(join(home, place.dir, `${sessionId}.json`), 'utf-8').catch(
          () => null
        )
        const published: unknown = file ? safeJson(file) : null
        if (isRecord(published)) {
          entries.push({ record: published })
        }
      }
    }
  }
  return entries
}

/** Applies this session's CLI routing and per-session broker auth env from its published file before
 *  trading the token, so stale routing or broker endpoints inherited from a shared process never leak. */
function applyPublishedSessionCliEnv(
  env: NodeJS.ProcessEnv,
  published: Record<string, unknown> | undefined
): void {
  if (!published) {
    return
  }
  for (const key of SHARED_TOOL_PROCESS_CLI_ENV) {
    // The packaged Windows launcher owns KNOTPORT_CLI_COMMAND ('knotport' | 'knotport-ide'); don't clobber or clear it.
    if (key === 'KNOTPORT_CLI_COMMAND' && env.KNOTPORT_WINDOWS_PACKAGED_CLI_LAUNCHER === '1') {
      continue
    }
    if (!(key in published)) {
      continue
    }
    const value = published[key]
    if (value === null) {
      delete env[key]
    } else if (typeof value === 'string') {
      env[key] = value
    }
  }
  for (const key of AGENT_BROKER_SESSION_ENV) {
    if (!(key in published)) {
      delete env[key]
      continue
    }
    const value = published[key]
    if (value === null || (typeof value === 'string' && value.trim().length === 0)) {
      delete env[key]
    } else if (typeof value === 'string') {
      env[key] = value
    }
  }
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

/** Shared `agy acp` spawns synced `mcp_config.json` bridges once across all chats, bots and workers,
 *  so `knotport mcp connect --agent antigravity` stays inert there instead of failing pre-init or authorizing siblings. */
export function isSharedAntigravityMcpConnect(
  commandPath: readonly string[],
  flags: ReadonlyMap<string, string | boolean>,
  env: NodeJS.ProcessEnv
): boolean {
  if (
    commandPath.length !== 2 ||
    commandPath[0] !== 'mcp' ||
    commandPath[1] !== 'connect' ||
    env[KNOTPORT_SHARED_TOOL_PROCESS_PROVIDER_ENV]?.trim() !== 'antigravity'
  ) {
    return false
  }
  const id = flags.get('id')
  const agent = flags.get('agent')
  return (
    typeof id === 'string' &&
    id.trim().length > 0 &&
    typeof agent === 'string' &&
    agent.trim() === 'antigravity' &&
    flags.get('workspace') !== true
  )
}

/** A chat whose tools run in a process other chats share carries a token in place of its identity:
 *  trade it with this host once, before anything reads the identity. Without an answer the command
 *  runs nothing: as no one it would pass as the owner, past a bot's own limits. */
export async function adoptSessionToolCaller(
  env: NodeJS.ProcessEnv,
  trade: (token: string) => Promise<unknown>
): Promise<void> {
  let token = env[KNOTPORT_AGENT_SESSION_TOOL_TOKEN_ENV]?.trim()
  let matched: Record<string, unknown> | undefined
  const sharedProvider = env[KNOTPORT_SHARED_TOOL_PROCESS_PROVIDER_ENV]?.trim()
  if (!token && sharedProvider) {
    const required = await readRequiredSharedProviderSession(env, sharedProvider)
    if (required) {
      token = required.token
      matched = required.record
    }
  }
  if (!token) {
    const entries = await readPluginPublishedSessions(env)
    if (entries.some((entry) => entry.record[SHARED_TOOL_PROCESS_BOT_FIELD] === '1')) {
      throw new RuntimeClientError(
        'session_tool_caller_missing',
        "This bot's tool ran without its Knotport identity (its chat closed, or Knotport's plugin stopped serving it), so it ran nothing. Start a new chat with the bot."
      )
    }
    return
  }
  if (!matched && !sharedProvider) {
    const entries = await readPluginPublishedSessions(env)
    matched = entries.find(
      (entry) => entry.record[KNOTPORT_AGENT_SESSION_TOOL_TOKEN_ENV] === token
    )?.record
  }
  // Load the session's CLI routing env before trading the token so the local client connects to this session's Knotport.
  applyPublishedSessionCliEnv(env, matched)
  // The token stays: a CLI that runs itself again (packaged re-entry) trades it again.
  // The shared process's own identity is whichever chat started it.
  for (const key of CALLER_IDENTITY_ENV) {
    delete env[key]
  }
  const answer = await trade(token).catch((error: unknown) => {
    throw new RuntimeClientError(
      'session_tool_caller_unavailable',
      `Knotport could not confirm which chat ran this command, so it ran nothing: ${error instanceof Error ? error.message : String(error)}`
    )
  })
  const caller = isRecord(answer) && isRecord(answer.env) ? answer.env : null
  if (!caller) {
    throw new RuntimeClientError(
      'session_tool_caller_ended',
      "This command's chat process has ended in Knotport (the chat closed or restarted, or Knotport did), so it ran nothing. Run it again from the chat."
    )
  }
  for (const key of CALLER_IDENTITY_ENV) {
    const value = caller[key]
    if (typeof value === 'string' && value.length > 0) {
      env[key] = value
    }
  }
  for (const key of AGENT_BROKER_SESSION_ENV) {
    const value = caller[key]
    if (typeof value === 'string' && value.length > 0) {
      env[key] = value
    } else {
      delete env[key]
    }
  }
}
