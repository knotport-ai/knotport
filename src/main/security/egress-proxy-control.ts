// Control-socket transport and types for `knotport-guard proxy`.
import { createHash } from 'node:crypto'
import { chmod, mkdir, unlink } from 'node:fs/promises'
import { createConnection } from 'node:net'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

export type EgressDomainAllowScope = 'once' | 'bot' | 'global'

export type EgressProxyEnv = {
  HTTP_PROXY: string
  HTTPS_PROXY: string
  NO_PROXY: string
}

export type EgressBlockedDomainEvent = {
  eventId: string
  domain: string
  method: string
  timestamp: number
}

export type EgressProxyHealth = {
  ok: boolean
  ready: boolean
  port: number
  pid: number
  allowedDomains: string[]
  ruleCount: number
  blockedEventCount: number
}

export type EgressProxyStatus = {
  running: boolean
  port: number | null
  pid: number | null
  controlSocket: string | null
  allowedDomains: string[]
  recentBlockedEvents: EgressBlockedDomainEvent[]
  ruleCount: number
  unavailableReason?: string
}

export type EgressSecretRuleInput = {
  id: string
  botId?: string
  placeholder: string
  targetHost: string
  headerName: string
  realSecret: string
}

export type EgressProxyStartOptions = {
  userDataDir?: string
  controlSocketPath?: string
  port?: number
  allowDomains?: readonly string[]
  binaryPath?: string | null
  pollIntervalMs?: number
  startupTimeoutMs?: number
}

export type StartupReadyPayload = {
  ready: boolean
  port: number
  controlSocket: string
  pid: number
}

export type ControlResponse = Record<string, unknown> & {
  ok?: boolean
  error?: string
}

const DEFAULT_CONTROL_TIMEOUT_MS = 3_000
const MAX_UNIX_SOCKET_PATH_BYTES = 96

export function resolveDefaultControlSocketPath(userDataDir?: string): string {
  const baseDir = userDataDir?.trim() || join(homedir(), '.knotport')
  const preferred = join(baseDir, 'knotport-guard-proxy.sock')
  if (
    process.platform === 'win32' ||
    Buffer.byteLength(preferred, 'utf8') <= MAX_UNIX_SOCKET_PATH_BYTES
  ) {
    return preferred
  }
  // macOS caps AF_UNIX sun_path at 104 bytes; fall back to a short 0o700 dir in tmpdir when userData is deep.
  const digest = createHash('sha256').update(baseDir).digest('hex').slice(0, 12)
  return join(tmpdir(), `kpg-${digest}`, 'proxy.sock')
}

export async function ensurePrivateParentDir(filePath: string): Promise<void> {
  const parent = dirname(filePath)
  await mkdir(parent, { recursive: true, mode: 0o700 })
  if (process.platform !== 'win32') {
    try {
      await chmod(parent, 0o700)
    } catch {
      // Ignore permission adjustment failures on read-only or shared parent dirs.
    }
  }
}

export async function removeStaleSocket(socketPath: string): Promise<void> {
  try {
    await unlink(socketPath)
  } catch {
    // Missing or already cleaned up.
  }
}

export function sendControlSocketCommand(
  socketPath: string,
  payload: Record<string, unknown>,
  timeoutMs = DEFAULT_CONTROL_TIMEOUT_MS
): Promise<ControlResponse> {
  return new Promise((resolve, reject) => {
    let settled = false
    let raw = ''
    const socket = createConnection({ path: socketPath })

    const finish = (error: Error | null, result?: ControlResponse): void => {
      if (settled) {
        return
      }
      settled = true
      clearTimeout(timer)
      socket.destroy()
      if (error) {
        reject(error)
      } else {
        resolve(result ?? {})
      }
    }

    const timer = setTimeout(() => {
      finish(new Error(`Egress proxy control request timed out after ${timeoutMs}ms`))
    }, timeoutMs)
    timer.unref?.()

    socket.once('connect', () => {
      socket.write(`${JSON.stringify(payload)}\n`)
    })

    socket.on('data', (chunk) => {
      raw += chunk.toString('utf8')
      const idx = raw.indexOf('\n')
      if (idx === -1) {
        return
      }
      const line = raw.slice(0, idx).trim()
      try {
        finish(null, JSON.parse(line) as ControlResponse)
      } catch (error) {
        finish(
          new Error(
            `Invalid control response JSON: ${error instanceof Error ? error.message : String(error)}`
          )
        )
      }
    })

    socket.once('error', (error) => finish(error))
    socket.once('end', () => {
      if (!settled) {
        finish(new Error('Egress proxy control socket closed before response'))
      }
    })
  })
}

export function extractStringList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : []
}

export function extractBlockedEvents(value: unknown): EgressBlockedDomainEvent[] {
  if (!Array.isArray(value)) {
    return []
  }
  const events: EgressBlockedDomainEvent[] = []
  for (const item of value) {
    if (!item || typeof item !== 'object') {
      continue
    }
    const rec = item as Record<string, unknown>
    if (
      typeof rec.eventId === 'string' &&
      typeof rec.domain === 'string' &&
      typeof rec.timestamp === 'number'
    ) {
      events.push({
        eventId: rec.eventId,
        domain: rec.domain,
        method: typeof rec.method === 'string' ? rec.method : 'HTTP',
        timestamp: rec.timestamp
      })
    }
  }
  return events
}

export async function controlHealth(
  socketPath: string,
  fallbackPort: number,
  fallbackPid: number
): Promise<EgressProxyHealth | null> {
  const resp = await sendControlSocketCommand(socketPath, { op: 'health' })
  if (resp.ok !== true) {
    return null
  }
  return {
    ok: true,
    ready: resp.ready === true,
    port: typeof resp.port === 'number' ? resp.port : fallbackPort,
    pid: typeof resp.pid === 'number' ? resp.pid : fallbackPid,
    allowedDomains: extractStringList(resp.allowedDomains),
    ruleCount: typeof resp.ruleCount === 'number' ? resp.ruleCount : 0,
    blockedEventCount: typeof resp.blockedEventCount === 'number' ? resp.blockedEventCount : 0
  }
}

export async function controlAllowDomain(
  socketPath: string,
  domain: string,
  scope: EgressDomainAllowScope,
  botId?: string
): Promise<{
  ok: boolean
  domain: string
  scope: EgressDomainAllowScope
  allowedDomains: string[]
}> {
  const resp = await sendControlSocketCommand(socketPath, {
    op: 'allow_domain',
    domain,
    scope,
    ...(botId ? { botId } : {})
  })
  return {
    ok: resp.ok === true,
    domain: typeof resp.domain === 'string' ? resp.domain : domain,
    scope,
    allowedDomains: extractStringList(resp.allowedDomains)
  }
}

export async function controlRegisterSecretRule(
  socketPath: string,
  rule: EgressSecretRuleInput
): Promise<{ ok: boolean; id: string; ruleCount: number }> {
  const resp = await sendControlSocketCommand(socketPath, {
    op: 'register_secret_rule',
    id: rule.id,
    ...(rule.botId ? { botId: rule.botId } : {}),
    placeholder: rule.placeholder,
    targetHost: rule.targetHost,
    headerName: rule.headerName,
    realSecret: rule.realSecret
  })
  return {
    ok: resp.ok === true,
    id: typeof resp.id === 'string' ? resp.id : rule.id,
    ruleCount: typeof resp.ruleCount === 'number' ? resp.ruleCount : 0
  }
}

export async function controlDenyDomain(
  socketPath: string,
  input: { eventId?: string; domain?: string }
): Promise<{ ok: boolean; removed: number }> {
  const resp = await sendControlSocketCommand(socketPath, {
    op: 'dismiss_blocked_event',
    ...(input.eventId ? { eventId: input.eventId } : {}),
    ...(input.domain ? { domain: input.domain } : {})
  })
  return { ok: resp.ok === true, removed: typeof resp.removed === 'number' ? resp.removed : 0 }
}

export async function controlRevokeSecretRule(
  socketPath: string,
  id: string
): Promise<{ ok: boolean; removed: number; ruleCount: number }> {
  const resp = await sendControlSocketCommand(socketPath, { op: 'revoke_secret_rule', id })
  return {
    ok: resp.ok === true,
    removed: typeof resp.removed === 'number' ? resp.removed : 0,
    ruleCount: typeof resp.ruleCount === 'number' ? resp.ruleCount : 0
  }
}

export async function controlRevokeBotRules(
  socketPath: string,
  botId: string
): Promise<{ ok: boolean; botId: string; removed: number; ruleCount: number }> {
  const resp = await sendControlSocketCommand(socketPath, { op: 'revoke_bot_rules', botId })
  return {
    ok: resp.ok === true,
    botId,
    removed: typeof resp.removed === 'number' ? resp.removed : 0,
    ruleCount: typeof resp.ruleCount === 'number' ? resp.ruleCount : 0
  }
}
