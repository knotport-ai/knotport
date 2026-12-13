// The Node that runs Node runtime tests in place of Electron main. Run directly, it fetches the
// pinned Node into the cache every checkout of this repository shares.
import { join } from 'node:path'
import { isDirectInvocation } from '../../tool-invocation/script-entry-detection.mjs'

const FETCH_COMMAND =
  'node config/scripts/test-runtime/execution-policy/vitest-node-runtime-executable.mjs'

// Electron main's row caches key SQLite text with NUL separators; Node before 24.16 (and 25)
// returns such text cut at the NUL.
function readsSqliteTextWithNul() {
  try {
    const db = new (process.getBuiltinModule('node:sqlite').DatabaseSync)(':memory:')
    try {
      return db.prepare("SELECT 'a' || char(0) || 'b' AS text").get().text === 'a\0b'
    } finally {
      db.close()
    }
  } catch {
    return false
  }
}

async function pinnedNode() {
  const [downloads, { currentTarget }, { NODE_RUNTIME_PIN }, { resolveGitCommonDir }] =
    await Promise.all([
      import('../../knotportd-distribution/prebuilds/pinned-node-downloads.mjs'),
      import('../../knotportd-distribution/prebuilds/server-build-target.mjs'),
      import('../../../../src/shared/node-runtime/node-runtime-pin.ts'),
      import('../../electron-installation/shared-dist-cache/shared-electron-dist-cache.mjs')
    ])
  const cacheDirs = [downloads.pinnedNodeCacheDir()]
  try {
    const root = join(import.meta.dirname, '../../../..')
    cacheDirs.unshift(join(resolveGitCommonDir(root), 'knotport-cache', 'node-runtime'))
  } catch {
    // A folder workspace keeps only its own cache.
  }
  return { downloads, target: currentTarget(), version: NODE_RUNTIME_PIN.version, cacheDirs }
}

/**
 * This Node when it reads SQLite text as Electron main does, else the pinned Node when it is
 * already on disk, else the problem and the command that fetches it. Never downloads.
 */
export async function resolveNodeRuntimeExecutable() {
  const host = process.versions.node
  if (readsSqliteTextWithNul()) {
    return { executable: process.execPath, version: host }
  }
  try {
    const { downloads, target, version, cacheDirs } = await pinnedNode()
    for (const cacheDir of cacheDirs) {
      const executable = await downloads.cachedPinnedNodeExecutable({ target, cacheDir })
      if (executable) {
        return {
          executable,
          version,
          notice: `Node ${host} cuts SQLite text at a NUL; running the Node runtime tests under the pinned Node ${version}.`
        }
      }
    }
    return {
      problem: `Node ${host} cuts SQLite text at a NUL, unlike Electron main, and the pinned Node ${version} is not on this machine. Fetch it once with: ${FETCH_COMMAND}`
    }
  } catch (error) {
    return {
      problem: `Node ${host} cuts SQLite text at a NUL, unlike Electron main, and the pinned Node could not be looked up: ${error instanceof Error ? error.message : String(error)}`
    }
  }
}

if (isDirectInvocation(import.meta.url, process.argv[1])) {
  const { downloads, target, cacheDirs } = await pinnedNode()
  console.log(await downloads.ensurePinnedNodeExecutable({ target, cacheDir: cacheDirs[0] }))
}
