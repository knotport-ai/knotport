import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import { spawnProcess } from '@knotport/process-host'
import { createHash } from 'node:crypto'
import { lstat, mkdir } from 'node:fs/promises'
import { createConnection, type Socket } from 'node:net'
import { dirname, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { z } from 'zod'
import { ResourceHost, ResourcePower } from '../../shared/orchestration/resource-telemetry'
import { resolveRustDaemonBinaryPath } from './rust-daemon-binary'

const MAX_FRAME = 256 * 1024
const Hello = lazyZodSchema(() =>
  z.object({ v: z.literal(1), capability: z.literal('resourceTelemetry') })
)
const Sample = lazyZodSchema(() =>
  z.object({
    v: z.literal(1),
    seq: z.number().int().positive(),
    startedAtMs: z.number().int().nonnegative(),
    sampledAtMs: z.number().int().nonnegative(),
    stale: z.boolean(),
    sleeping: z.boolean(),
    host: ResourceHost,
    power: ResourcePower
  })
)
export type ResourceReading = z.infer<typeof Sample>

export function resourceSocketPath(profile: string): string {
  // Stay below Darwin's sockaddr_un limit, including long user-data paths.
  const key = createHash('sha256').update(profile).digest('hex').slice(0, 24)
  return join('/tmp', `kp-resource-${process.getuid?.()}-${key}`, 'v1.sock')
}

async function connect(path: string, signal: AbortSignal): Promise<Socket> {
  const info = await lstat(path)
  if (!info.isSocket() || info.uid !== process.getuid?.() || (info.mode & 0o777) !== 0o600) {
    throw new Error('Invalid telemetry socket')
  }
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    const socket = createConnection({ path, signal })
    socket.setTimeout(3000, () => socket.destroy())
    socket.once('connect', () => resolve(socket))
    socket.once('error', reject)
    socket.once('close', () => reject(new Error('Telemetry closed')))
  })
}

function missing(error: unknown): boolean {
  return (
    error instanceof Error &&
    'code' in error &&
    (error.code === 'ENOENT' || error.code === 'ECONNREFUSED')
  )
}

export async function openResourceSocket(
  profile: string,
  signal: AbortSignal
): Promise<Socket | null> {
  if (process.platform !== 'darwin') {
    return null
  }
  const path = resourceSocketPath(profile)
  const dir = dirname(path)
  await mkdir(dir, { mode: 0o700, recursive: true })
  const info = await lstat(dir)
  if (!info.isDirectory() || info.uid !== process.getuid?.() || (info.mode & 0o777) !== 0o700) {
    throw new Error('Invalid telemetry directory')
  }
  try {
    return await connect(path, signal)
  } catch (error) {
    if (!missing(error)) {
      throw error
    }
  }
  const binary = await resolveRustDaemonBinaryPath()
  if (!binary) {
    return null
  }
  signal.throwIfAborted()
  const child = spawnProcess({
    program: binary,
    args: ['resources', '--socket', path, '--lease-dir', join(profile, 'resource-leases')],
    detached: true,
    stdio: 'ignore'
  })
  child.unref()
  await new Promise<void>((resolve, reject) => {
    child.once('error', reject)
    child.once('spawn', resolve)
  })
  // Another desktop process can win the daemon lock during startup.
  for (const ms of [25, 50, 100, 200, 400, 800]) {
    await delay(ms, undefined, { signal })
    try {
      return await connect(path, signal)
    } catch (error) {
      if (!missing(error)) {
        throw error
      }
    }
  }
  return null
}

/** Byte-bounded NDJSON. Consume only the newest observation in a buffered burst. */
export async function* resourceReadings(
  socket: Socket,
  workspace: string,
  active: boolean
): AsyncGenerator<ResourceReading> {
  let partial = Buffer.alloc(0)
  let ready = false
  let cursor = 0
  // Transport activity alone cannot keep an old observation fresh.
  const watchdog = setTimeout(() => socket.destroy(), 3000)
  try {
    socket.write(
      `${JSON.stringify({ v: 1, capability: 'resourceTelemetry', workspace, active })}\n`
    )
    for await (const chunk of socket) {
      if (!Buffer.isBuffer(chunk)) {
        throw new Error('Expected binary socket data')
      }
      let start = 0
      let latest: ResourceReading | undefined
      while (start < chunk.length) {
        const end = chunk.indexOf(10, start)
        const part = chunk.subarray(start, end === -1 ? chunk.length : end)
        if (partial.length + part.length >= MAX_FRAME) {
          throw new Error('Oversized resource frame')
        }
        partial = Buffer.concat([partial, part])
        if (end === -1) {
          break
        }
        const data: unknown = JSON.parse(partial.toString('utf8'))
        partial = Buffer.alloc(0)
        start = end + 1
        if (!ready) {
          Hello.parse(data)
          ready = true
          continue
        }
        const reading = Sample.parse(data)
        if (reading.seq > cursor) {
          watchdog.refresh()
          cursor = reading.seq
          latest = reading
        }
      }
      if (latest) {
        yield latest
      }
    }
  } finally {
    clearTimeout(watchdog)
    socket.destroy()
  }
}
