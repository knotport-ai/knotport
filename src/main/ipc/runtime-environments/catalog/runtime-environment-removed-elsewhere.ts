import { parseExecutionHostId } from '../../../../shared/execution-host/execution-host'

/**
 * A server removed outside Settings (`knotport environment rm`, a script, a removal while the app
 * was closed) gets the teardown Settings' Remove runs. Its dropped session is the proof that it
 * left: Settings drops that session itself, so its own removals never come through here twice.
 */
export async function retireServersRemovedElsewhere(
  droppedSessionHostIds: readonly string[],
  retire: (environmentId: string) => Promise<void> | void
): Promise<void> {
  const removedIds = new Set(
    droppedSessionHostIds.flatMap((hostId) => {
      const parsed = parseExecutionHostId(hostId)
      return parsed?.kind === 'runtime' ? [parsed.environmentId] : []
    })
  )
  // One server's failed teardown must not keep the next one's state alive.
  await Promise.all(
    [...removedIds].map(async (environmentId) => {
      try {
        await retire(environmentId)
      } catch (error) {
        console.warn('[runtime-environments] removed server cleanup failed:', {
          environmentId,
          error
        })
      }
    })
  )
}
