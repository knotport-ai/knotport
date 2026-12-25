// agy answers a session request with "Authentication required" both when it is signed out and when a
// network outage kept it from refreshing a login it still holds. Its own log for that process tells
// the two apart; with no log, a stored login on a host that can't reach Google reads as the outage.
// The log is only matched here: none of its text leaves this module.

import { open, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { AcpStartupAuthChild } from '../acp/acp-dialects/acp-dialect'
import { LOCAL_READ_OPEN_FLAGS } from '../filesystem/local-file-io/local-regular-file-read'
import { hostNetworkOffline, type HostNetworkProbe } from '../network/host-network-offline'
import { agyCredentialPresence, type AgyCredentialPresence } from './agy-credential-presence'
import { antigravityUserHome } from './antigravity-chat-user-skills'

export const AGY_LOG_TAIL_BYTES = 16 * 1024
const GOOGLE_TOKEN_HOST = 'oauth2.googleapis.com'

// agy 1.6: `token refresh failed due to network error: ... dial tcp: lookup oauth2.googleapis.com:
// no such host`, then `token validation failed due to network error (token may still be valid)`.
const NETWORK_FAILURE =
  /token (?:refresh|validation) failed due to network error|token may still be valid|dial tcp: lookup [^\s:]+(?: on \S+)?: no such host|\bi\/o timeout\b|\bnetwork is unreachable\b/i
// Google refused the stored refresh token: signed out, whatever else the log says.
const LOGIN_REFUSED = /\binvalid_grant\b/i

export type AgyAuthNetworkProbe = HostNetworkProbe & {
  credentialPresence?: (home: string, env: NodeJS.ProcessEnv) => Promise<AgyCredentialPresence>
}

/** The last 16 KiB of this process's own `acp-server-<time>-<pid>.log`, or undefined when there is
 *  none to read. */
export async function readAgyProcessLogTail(
  logDirectory: string | undefined,
  pid: number | undefined
): Promise<string | undefined> {
  if (!logDirectory || pid === undefined) {
    return undefined
  }
  const names = await readdir(logDirectory).catch(() => [])
  // The name leads with its start time, so the last is this PID's latest run.
  const name = names
    .filter((entry) => entry.startsWith('acp-server-') && entry.endsWith(`-${pid}.log`))
    .sort()
    .at(-1)
  if (!name) {
    return undefined
  }
  const file = await open(join(logDirectory, name), LOCAL_READ_OPEN_FLAGS).catch(() => null)
  if (!file) {
    return undefined
  }
  try {
    const stats = await file.stat()
    if (!stats.isFile()) {
      return undefined
    }
    const length = Math.min(stats.size, AGY_LOG_TAIL_BYTES)
    const buffer = Buffer.alloc(length)
    const { bytesRead } = await file.read(buffer, 0, length, stats.size - length)
    return buffer.subarray(0, bytesRead).toString('utf8')
  } finally {
    await file.close()
  }
}

/** Whether agy's log says a network failure, not a refused login, stopped its sign-in. */
export function agyLogShowsNetworkAuthFailure(log: string): boolean {
  return !LOGIN_REFUSED.test(log) && NETWORK_FAILURE.test(log)
}

/** Whether agy refused to start a session for sign-in only because it couldn't reach Google to
 *  refresh a login it still holds. */
export async function agyStartupAuthIsTransient(
  child: AcpStartupAuthChild,
  probe: AgyAuthNetworkProbe = {}
): Promise<boolean> {
  const log = await readAgyProcessLogTail(child.logDirectory, child.pid)
  if (log !== undefined) {
    return agyLogShowsNetworkAuthFailure(log)
  }
  // The host's reach is read first: online, the refusal stands without asking the keyring.
  if (!(await hostNetworkOffline([GOOGLE_TOKEN_HOST], probe))) {
    return false
  }
  const presence = probe.credentialPresence ?? ((home, env) => agyCredentialPresence(home, { env }))
  // The launch environment's HOME holds agy's own login.
  return (await presence(antigravityUserHome(child.env), child.env)) === 'present'
}
