import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { removeTempDirs } from '../../../../shared/testing/remove-temp-dirs.test-support'
import { runAllCleanups } from '../../../../shared/testing/run-all-cleanups.test-support'

/**
 * A data directory for one chat under test. Parallel workers share one temp root and these tests share
 * one session id, so with `tmpdir()` itself two workers claim the same session store and one is refused.
 * Run `disposals` last to first, so the chat closes before its directory goes.
 */
export async function ownAcpDataDirectory(disposals: (() => Promise<void>)[]): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'knotport-acp-data-'))
  disposals.push(() => removeTempDirs([directory]))
  return directory
}

/** Closes a chat under test in order: its router, its host, then every agent it started. */
export function closeAcpChat(
  router: { closeAll: () => Promise<void> },
  rig: { dispose: () => Promise<void> },
  agents: readonly { close: () => void }[]
): Promise<void> {
  return runAllCleanups(
    [() => router.closeAll(), () => rig.dispose(), ...agents.map((agent) => () => agent.close())],
    'Chat fixture disposal failed'
  )
}
