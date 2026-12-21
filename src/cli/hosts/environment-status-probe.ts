import type { RuntimeStatus } from '../../shared/remote-runtime/session-graph/runtime-session-contracts'
import { RuntimeClient } from '../runtime/client'
import { cliErrorCode } from '../output/cli-error'

export type EnvironmentReachability =
  | { status: 'online'; machineName?: string; platform?: string }
  | { status: 'offline'; reason: string }

const STATUS_PROBE_TIMEOUT_MS = 5_000

/** Dials each saved server once, in parallel, so one unreachable server costs one timeout in total. */
export async function probeEnvironments(
  userDataPath: string,
  environmentIds: readonly string[],
  timeoutMs = STATUS_PROBE_TIMEOUT_MS
): Promise<Map<string, EnvironmentReachability>> {
  const probed = await Promise.all(
    environmentIds.map(async (environmentId): Promise<[string, EnvironmentReachability]> => [
      environmentId,
      await probeEnvironment(userDataPath, environmentId, timeoutMs)
    ])
  )
  return new Map(probed)
}

async function probeEnvironment(
  userDataPath: string,
  environmentId: string,
  timeoutMs: number
): Promise<EnvironmentReachability> {
  try {
    const client = new RuntimeClient(userDataPath, timeoutMs, null, environmentId)
    const { result } = await client.call<RuntimeStatus>('status.get', undefined, { timeoutMs })
    return {
      status: 'online',
      ...(result.machineName ? { machineName: result.machineName } : {}),
      ...(result.hostPlatform ? { platform: result.hostPlatform } : {})
    }
  } catch (error) {
    return { status: 'offline', reason: cliErrorCode(error) ?? 'unreachable' }
  }
}
