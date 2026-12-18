import { execFile } from 'node:child_process'
import { statfs } from 'node:fs/promises'
import { totalmem } from 'node:os'
import { promisify } from 'node:util'
import {
  isSwapElevated,
  volumeSpace,
  type HostResourceHealth,
  type SwapUsage,
  type VolumeSpace
} from '../../shared/diagnostics/resource-health'

const execFileAsync = promisify(execFile)
const SAMPLE_INTERVAL_MS = 30_000
let sample: { at: number; result: Promise<HostResourceHealth> } | undefined

export function parseDarwinSwapUsage(output: string, ramBytes: number): SwapUsage | undefined {
  const match =
    /\btotal\s*=\s*(\d+(?:\.\d+)?)([KMGT])\s+used\s*=\s*(\d+(?:\.\d+)?)([KMGT])\b/i.exec(output)
  if (!match) {
    return undefined
  }
  const bytes = (n: string, unit: string) =>
    Math.round(Number(n) * 1024 ** ('KMGT'.indexOf(unit.toUpperCase()) + 1))
  const totalBytes = bytes(match[1], match[2])
  const usedBytes = bytes(match[3], match[4])
  if (
    !Number.isSafeInteger(totalBytes) ||
    !Number.isSafeInteger(usedBytes) ||
    usedBytes > totalBytes
  ) {
    return undefined
  }
  return { totalBytes, usedBytes, elevated: isSwapElevated(usedBytes, ramBytes) }
}

export async function readVolumeSpace(path: string): Promise<VolumeSpace | undefined> {
  try {
    const { bsize, bavail, blocks } = await statfs(path)
    return volumeSpace(bsize, bavail, blocks)
  } catch {
    return undefined
  }
}

async function readSwapUsage(): Promise<SwapUsage | undefined> {
  try {
    const { stdout } = await execFileAsync('/usr/sbin/sysctl', ['-n', 'vm.swapusage'], {
      timeout: 1_000,
      maxBuffer: 4096,
      env: { LC_ALL: 'C' }
    })
    return parseDarwinSwapUsage(stdout, totalmem())
  } catch {
    return undefined
  }
}

// Resource Manager and cleanup share even failed probes, so a busy host never spawns per poll.
export async function collectHostResourceHealth(
  refresh = false
): Promise<HostResourceHealth | undefined> {
  if (process.platform !== 'darwin') {
    return undefined
  }
  const at = performance.now()
  if (refresh || !sample || at - sample.at >= SAMPLE_INTERVAL_MS) {
    sample = {
      at,
      result: Promise.all([readSwapUsage(), readVolumeSpace('/')]).then(([swap, systemVolume]) => ({
        ...(swap ? { swap } : {}),
        ...(systemVolume ? { systemVolume } : {})
      }))
    }
  }
  return sample.result
}
