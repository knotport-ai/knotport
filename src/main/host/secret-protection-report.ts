import { dirname, join } from 'node:path'
import { readFile, writeFile } from 'node:fs/promises'
import { getSecretStore } from '../../shared/secure-storage/secret-store'

/** Report protection gaps and recovery only on change; repeated startup warnings would obscure an unresolved keyring problem. */

type ReportOptions = {
  /** Profile data file; the report state lives beside it. */
  dataFile: string
  log?: (message: string) => void
  /** Escape hatch for support: re-report even if unchanged. */
  force?: boolean
  /** An inconclusive diagnostic leaves the previous report intact. */
  describeProtectionGap?: () => Promise<string | null | undefined>
  recoveryMessage?: string
}

type ReportState = { lastReportedGap: string | null }

function stateFile(dataFile: string): string {
  return join(dirname(dataFile), 'knotport-secret-protection.json')
}

async function readState(path: string): Promise<ReportState | null> {
  try {
    const parsed: unknown = JSON.parse(await readFile(path, 'utf-8'))
    if (parsed && typeof parsed === 'object' && 'lastReportedGap' in parsed) {
      const value = parsed.lastReportedGap
      return { lastReportedGap: typeof value === 'string' ? value : null }
    }
  } catch {
    // Missing or corrupt: treat as never reported and report again.
  }
  return null
}

export async function reportSecretProtectionGap(options: ReportOptions): Promise<void> {
  const log = options.log ?? ((message: string) => console.warn(message))
  let gap: string | null | undefined
  try {
    gap = options.describeProtectionGap
      ? await options.describeProtectionGap()
      : getSecretStore().describeProtectionGap()
  } catch (error) {
    // Diagnostics must not preempt the useful error from the first real secret read.
    log(`[secrets] could not determine at-rest protection: ${String(error)}`)
    return
  }
  if (gap === undefined) {
    return
  }

  const path = stateFile(options.dataFile)
  const previous = await readState(path)
  const changed = previous === null || previous.lastReportedGap !== gap

  if (changed || options.force) {
    if (gap) {
      log(`[secrets] ${gap}`)
    } else if (previous?.lastReportedGap) {
      // Silence would leave the previous unprotected warning unresolved.
      log(
        `[secrets] ${options.recoveryMessage ?? 'At-rest protection is now provided by the OS keyring.'}`
      )
    }
  }

  if (changed) {
    try {
      await writeFile(path, JSON.stringify({ lastReportedGap: gap }), 'utf-8')
    } catch (error) {
      // Re-reporting next launch is preferable to failing startup.
      log(`[secrets] could not persist the protection report state: ${String(error)}`)
    }
  }
}
