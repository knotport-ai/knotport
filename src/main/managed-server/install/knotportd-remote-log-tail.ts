// Decorate logged errors with a bounded redacted host tail, never telemetry; missing host evidence preserves the original failure.
import { redactString } from '../../../shared/observability/redactor'
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import { KNOTPORTD_LOG_FILENAME } from './knotportd-remote-host-support'
import { execCommand } from '../../ssh/remote-exec/remote-exec-command'
import {
  isWindowsRemoteHost,
  joinRemotePath,
  type RemoteHostPlatform
} from '../../ssh/remote-host/ssh-remote-platform'
import {
  knotportdWindowsSlotOpCommand,
  readKnotportdWindowsEncodedAnswer
} from './knotportd-remote-windows-node'
import { KNOTPORTD_WINDOWS_LOG_TAIL_MARKER } from '../host-state/knotportd-windows-host-script'
import type { KnotportdRemoteExecTarget } from './knotportd-remote-runtime-control'

export const KNOTPORTD_LOG_TAIL_LINES = 40
export const KNOTPORTD_LOG_TAIL_MAX_BYTES = 8 * 1024
// Error decoration must not add an unbounded delay.
const KNOTPORTD_LOG_TAIL_TIMEOUT_MS = 10_000

export function knotportdLogTailCommand(host: RemoteHostPlatform, slotDir: string): string {
  const log = joinRemotePath(host, slotDir, KNOTPORTD_LOG_FILENAME)
  if (isWindowsRemoteHost(host)) {
    return knotportdWindowsSlotOpCommand(host, slotDir, 'log-tail', [
      log,
      String(KNOTPORTD_LOG_TAIL_MAX_BYTES)
    ])
  }
  return `tail -c ${KNOTPORTD_LOG_TAIL_MAX_BYTES} ${quotePosixShell(log)} 2>/dev/null || true`
}

export function parseKnotportdLogTail(host: RemoteHostPlatform, output: string): string | null {
  const raw = isWindowsRemoteHost(host)
    ? (readKnotportdWindowsEncodedAnswer(output, KNOTPORTD_WINDOWS_LOG_TAIL_MARKER) ?? '')
    : output
  const bounded = Buffer.from(raw, 'utf8').subarray(-KNOTPORTD_LOG_TAIL_MAX_BYTES).toString('utf8')
  const lines = bounded.replace(/\s+$/u, '').split(/\r?\n/u).slice(-KNOTPORTD_LOG_TAIL_LINES)
  const tail = redactString(lines.join('\n'))
  return tail.trim() ? tail : null
}

async function readKnotportdLogTail(
  target: KnotportdRemoteExecTarget,
  slotDir: string
): Promise<string | null> {
  try {
    // Observe cancellation failures without reusing the already-aborted request signal.
    const output = await execCommand(target.conn, knotportdLogTailCommand(target.host, slotDir), {
      wrapCommand: target.host.commandDialect !== 'powershell',
      timeoutMs: KNOTPORTD_LOG_TAIL_TIMEOUT_MS
    })
    return parseKnotportdLogTail(target.host, output)
  } catch (error) {
    console.warn('[ssh] Could not read the knotportd.log tail:', error)
    return null
  }
}

export async function withKnotportdLogTail(
  target: KnotportdRemoteExecTarget,
  slotDir: string,
  message: string
): Promise<string> {
  const tail = await readKnotportdLogTail(target, slotDir)
  return tail ? `${message}\nLast lines of knotportd.log:\n${tail}` : message
}
