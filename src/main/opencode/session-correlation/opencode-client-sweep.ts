import { readlink } from 'node:fs/promises'
import { runProcess } from '@knotport/process-host'
import {
  readWindowsProcessTable,
  type WindowsProcessRow as NativeWindowsProcessRow
} from '../../windows/windows-process-table'

// Keep argv/start-time discovery independent of Electron’s memory collector for hook-process use.

export type ProcessIdentityRow = {
  pid: number
  ppid: number
  startedAtMs: number
  /** Kernel executable name preserves spaces lost by reconstructed args; empty falls back to argv[0]. */
  executable: string
  /** Reconstructed command-line approximation, not exact argument boundaries. */
  argv: string[]
}

const SWEEP_TIMEOUT_MS = 5_000
const SWEEP_MAX_BYTES = 10 * 1024 * 1024
const READLINK_TIMEOUT_MS = 1_000
const DEFAULT_MATCH_EXECUTABLES = ['opencode'] as const

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | undefined> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(undefined), ms)
    timer.unref?.()
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      () => {
        clearTimeout(timer)
        resolve(undefined)
      }
    )
  })
}

/** Parse pid/ppid/etime and optional kernel ucomm= without reading process argv. */
export function parsePsMetadataLine(
  line: string,
  nowMs: number,
  withExecutable: boolean
): ProcessIdentityRow | null {
  const match = withExecutable
    ? line.trim().match(/^(\S+)\s+(\S+)\s+(\S+)\s+([\s\S]*\S)\s*$/)
    : line.trim().match(/^(\S+)\s+(\S+)\s+(\S+)\s*$/)
  if (!match) {
    return null
  }
  const pid = Number.parseInt(match[1] ?? '', 10)
  const ppid = Number.parseInt(match[2] ?? '', 10)
  const startedAtMs = parsePsElapsedToMs(match[3] ?? '', nowMs)
  const executable = withExecutable ? (match[4] ?? '') : ''
  if (!Number.isFinite(pid) || !Number.isFinite(ppid) || startedAtMs === null) {
    return null
  }
  return { pid, ppid, startedAtMs, executable, argv: [] }
}

/** Convert ps elapsed time ([[dd-]hh:]mm:ss) to epoch start milliseconds; null for unknown formats. */
export function parsePsElapsedToMs(etime: string, nowMs: number): number | null {
  const match = etime.trim().match(/^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)$/)
  if (!match) {
    return null
  }
  const days = Number.parseInt(match[1] ?? '0', 10)
  const hours = Number.parseInt(match[2] ?? '0', 10)
  const minutes = Number.parseInt(match[3] ?? '0', 10)
  const seconds = Number.parseInt(match[4] ?? '0', 10)
  if ([days, hours, minutes, seconds].some((n) => !Number.isFinite(n) || n < 0)) {
    return null
  }
  return nowMs - ((days * 24 + hours) * 3_600 + minutes * 60 + seconds) * 1000
}

/** Group quoted paths; escaped quotes and unquoted spaces cannot preserve argv boundaries.
 * Use kernel executable names for classification; argv is for flag-adjacent values. */
export function splitCommandLineArgv(commandLine: string): string[] {
  const argv: string[] = []
  const pattern = /"([^"]*)"|(\S+)/g
  let match: RegExpExecArray | null
  while ((match = pattern.exec(commandLine)) !== null) {
    argv.push(match[1] ?? match[2] ?? '')
  }
  return argv.filter((part) => part.length > 0)
}

/** Parse reconstructed args, leaving executable empty for the comm join. */
export function parsePsArgsLine(line: string, nowMs: number): ProcessIdentityRow | null {
  // A split limit discards the remaining arguments.
  const match = line.trim().match(/^(\S+)\s+(\S+)\s+(\S+)\s+([\s\S]*\S)\s*$/)
  if (!match) {
    return null
  }
  const [, pidText, ppidText, etimeText, argsText] = match
  if (!pidText || !ppidText || !etimeText || !argsText) {
    return null
  }
  const pid = Number.parseInt(pidText, 10)
  const ppid = Number.parseInt(ppidText, 10)
  const startedAtMs = parsePsElapsedToMs(etimeText, nowMs)
  const argv = splitCommandLineArgv(argsText)
  if (
    !Number.isFinite(pid) ||
    !Number.isFinite(ppid) ||
    startedAtMs === null ||
    argv.length === 0
  ) {
    return null
  }
  return { pid, ppid, startedAtMs, executable: '', argv }
}

/** Keep all text after pid: kernel executable names can contain spaces. */
export function parsePsCommLine(line: string): { pid: number; executable: string } | null {
  const match = line.trim().match(/^(\S+)\s+([\s\S]*\S)\s*$/)
  if (!match) {
    return null
  }
  const [, pidText, executable] = match
  const pid = Number.parseInt(pidText ?? '', 10)
  if (!Number.isFinite(pid) || !executable) {
    return null
  }
  return { pid, executable }
}

/** Skip rows without kernel creation times because session bracketing requires them. */
export function nativeWindowsRowToIdentity(
  row: NativeWindowsProcessRow
): ProcessIdentityRow | null {
  if (!Number.isFinite(row.pid) || !Number.isFinite(row.ppid)) {
    return null
  }
  if (typeof row.creationTimeMs !== 'number' || !Number.isFinite(row.creationTimeMs)) {
    return null
  }
  const argv = splitCommandLineArgv(row.command)
  if (argv.length === 0) {
    return null
  }
  return {
    pid: row.pid,
    ppid: row.ppid,
    startedAtMs: row.creationTimeMs,
    executable: row.name,
    argv
  }
}

function executableBaseName(value: string): string {
  const bare = value.split(/[\\/]/).at(-1) ?? ''
  return bare.toLowerCase().replace(/\.exe$/, '')
}

function argvZeroBase(argv: readonly string[]): string {
  return executableBaseName(argv[0] ?? '')
}

export function isOpenCodeClientArgv(argv: readonly string[]): boolean {
  return isOpenCodeClientProcess({ executable: '', argv })
}

/** Prefer kernel executable names: reconstructed argv[0] may truncate paths containing spaces. */
export function isOpenCodeClientProcess(row: {
  executable: string
  argv: readonly string[]
}): boolean {
  const classified =
    row.executable && row.executable.length > 0
      ? executableBaseName(row.executable)
      : argvZeroBase(row.argv)
  if (classified !== 'opencode') {
    return false
  }
  // Binding the shared daemon as a pane client would misattribute the posts being corrected.
  return !row.argv.some((part) => part === 'serve' || part === '--service')
}

/**
 * Fail open to an empty process list.
 * On Unix, read only kernel executable names first (ucomm= on macOS, /proc/<pid>/exe on Linux) and
 * inspect args= only for PIDs matching `matchExecutables`, avoiding whole-host argv exposure.
 */
export async function sweepProcessIdentities(
  deps: {
    platform?: NodeJS.Platform
    run?: typeof runProcess
    nowMs?: number
    readWindowsTable?: () => Promise<NativeWindowsProcessRow[]>
    readProcExe?: (pid: number) => Promise<string>
    matchExecutables?: readonly string[]
  } = {}
): Promise<ProcessIdentityRow[]> {
  const platform = deps.platform ?? process.platform
  const run = deps.run ?? runProcess
  const nowMs = deps.nowMs ?? Date.now()
  const matchSet = new Set(
    (deps.matchExecutables ?? DEFAULT_MATCH_EXECUTABLES).map((name) => executableBaseName(name))
  )
  try {
    if (platform === 'win32') {
      // Use the native Windows process reader; whole-table PowerShell/CIM scans are retired.
      const readTable = deps.readWindowsTable ?? readWindowsProcessTable
      const rows = await readTable()
      return rows
        .map((row) => nativeWindowsRowToIdentity(row))
        .filter((row): row is ProcessIdentityRow => row !== null)
    }

    const useDarwinUcomm = platform === 'darwin'
    const metaOut = await execFileText(run, 'ps', [
      '-eo',
      useDarwinUcomm ? 'pid=,ppid=,etime=,ucomm=' : 'pid=,ppid=,etime='
    ])
    const rows = metaOut
      .split('\n')
      .map((line) => parsePsMetadataLine(line, nowMs, useDarwinUcomm))
      .filter((row): row is ProcessIdentityRow => row !== null)

    if (!useDarwinUcomm && platform === 'linux') {
      const readExe = deps.readProcExe ?? ((pid: number) => readlink(`/proc/${pid}/exe`))
      await Promise.all(
        rows.map(async (row) => {
          const target = await withTimeout(readExe(row.pid), READLINK_TIMEOUT_MS)
          if (target) {
            row.executable = target.replace(/ \(deleted\)$/, '')
          }
        })
      )
    }

    const candidatePids = rows
      .filter(
        (row) => row.executable.length > 0 && matchSet.has(executableBaseName(row.executable))
      )
      .map((row) => row.pid)

    if (candidatePids.length === 0) {
      return rows
    }

    try {
      const argsOut = await execFileText(run, 'ps', [
        '-o',
        'pid=,ppid=,etime=,args=',
        '-p',
        candidatePids.join(',')
      ])
      const argvByPid = new Map<number, string[]>()
      for (const line of argsOut.split('\n')) {
        const parsed = parsePsArgsLine(line, nowMs)
        if (parsed && !argvByPid.has(parsed.pid)) {
          argvByPid.set(parsed.pid, parsed.argv)
        }
      }
      for (const row of rows) {
        const argv = argvByPid.get(row.pid)
        if (argv) {
          row.argv = argv
        }
      }
    } catch (err) {
      console.warn('[opencode-binder] targeted candidate args sweep failed', err)
    }
    return rows
  } catch (err) {
    console.warn('[opencode-binder] process sweep failed; skipping round', err)
    return []
  }
}

async function execFileText(
  run: typeof runProcess,
  program: string,
  args: string[]
): Promise<string> {
  const result = await run({
    program,
    args,
    timeoutMs: SWEEP_TIMEOUT_MS,
    maxOutputBytes: SWEEP_MAX_BYTES
  })
  if (result.timedOut || result.code !== 0) {
    throw new Error(`${program} exited ${result.code ?? 'on timeout'}`)
  }
  return result.stdout
}
