import { runProcess } from '@knotport/process-host'
import { totalmem } from 'node:os'
import { collectHostMemory } from './host-memory'

const MiB = 1024 * 1024

// vm_stat exposes internal pages as "Anonymous pages". Count physical compressor
// pages, not the potentially much larger number of pages stored in them.
export function parseDarwinUsedBytes(output: string, total: number): number | null {
  const pageSize = Number(/page size of (\d+) bytes/.exec(output)?.[1])
  const internal = Number(/^Anonymous pages:\s*(\d+)\.?$/m.exec(output)?.[1])
  const purgeable = Number(/^Pages purgeable:\s*(\d+)\.?$/m.exec(output)?.[1])
  const wired = Number(/^Pages wired down:\s*(\d+)\.?$/m.exec(output)?.[1])
  const compressed = Number(/^Pages occupied by compressor:\s*(\d+)\.?$/m.exec(output)?.[1])
  if (
    !pageSize ||
    ![pageSize, internal, purgeable, wired, compressed].every(Number.isSafeInteger)
  ) {
    return null
  }
  return Math.min(total, (Math.max(0, internal - purgeable) + wired + compressed) * pageSize)
}

export async function telemetryMemory() {
  if (process.platform !== 'darwin') {
    const memory = await collectHostMemory()
    return { ramUsedMiB: memory.usedMemory / MiB, ramTotalMiB: memory.totalMemory / MiB }
  }
  const total = totalmem()
  const result = await runProcess({
    program: '/usr/bin/vm_stat',
    args: [],
    env: { ...process.env, LC_ALL: 'C' },
    timeoutMs: 1000,
    maxOutputBytes: 64 * 1024
  }).catch(() => null)
  const used =
    result?.code === 0 && !result.timedOut ? parseDarwinUsedBytes(result.stdout, total) : null
  return { ramUsedMiB: used === null ? null : used / MiB, ramTotalMiB: total / MiB }
}
