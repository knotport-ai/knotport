import { createHash } from 'node:crypto'
import type {
  ResourceCleanupEstimate,
  ResourceCleanupRequest,
  ResourceCleanupSnapshot
} from '../../../shared/workspace-cleanup/resource-cleanup'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import {
  listOrphanedCacheStages,
  removeOrphanedCacheStage
} from '../../git/worktrees/worktree-cache-staging'
import { collectHostResourceHealth } from '../../memory/resource-health'
import { recheckCacheOwner, removeBuildCache, scanBuildCaches } from './resource-build-caches'
import type { DisposableTree } from './resource-cleanup-tree'

function estimate(trees: DisposableTree[], count = trees.length): ResourceCleanupEstimate {
  const hash = createHash('sha256')
  let bytes = 0
  for (const tree of trees) {
    hash.update(JSON.stringify([tree.path, tree.fingerprint]))
    bytes += tree.bytes
  }
  return { bytes, count, revision: hash.digest('hex') }
}

async function inventory(runtime: KnotportRuntimeService) {
  const [caches, temporary] = await Promise.all([
    scanBuildCaches(runtime),
    listOrphanedCacheStages()
  ])
  return {
    caches,
    temporary,
    estimates: {
      caches: estimate(caches, new Set(caches.map((entry) => entry.owner.worktreeId)).size),
      temporary: estimate(temporary)
    }
  }
}

async function measure(
  runtime: KnotportRuntimeService,
  refresh = false
): Promise<ResourceCleanupSnapshot> {
  const [current, health] = await Promise.all([
    inventory(runtime),
    collectHostResourceHealth(refresh)
  ])
  return { ...current.estimates, health }
}

export function createResourceCleanup(runtime: KnotportRuntimeService) {
  let operation: Promise<ResourceCleanupSnapshot> | undefined
  return async (request?: ResourceCleanupRequest): Promise<ResourceCleanupSnapshot> => {
    if (operation) {
      if (request !== undefined) {
        throw new Error('Resource cleanup is already running')
      }
      return operation
    }
    operation = request === undefined ? measure(runtime) : clear(runtime, request)
    try {
      return await operation
    } finally {
      operation = undefined
    }
  }
}

async function clear(
  runtime: KnotportRuntimeService,
  request: ResourceCleanupRequest
): Promise<ResourceCleanupSnapshot> {
  if (
    !request ||
    (request.kind !== 'caches' && request.kind !== 'temporary') ||
    typeof request.revision !== 'string'
  ) {
    throw new Error('Invalid cleanup selection')
  }
  const current = await inventory(runtime)
  let changed = current.estimates[request.kind].revision !== request.revision
  if (!changed && request.kind === 'caches') {
    for (const cache of current.caches) {
      if (!(await removeBuildCache(cache, (owner) => recheckCacheOwner(runtime, owner)))) {
        changed = true
      }
    }
  } else if (!changed) {
    for (const stage of current.temporary) {
      if (!(await removeOrphanedCacheStage(stage))) {
        changed = true
      }
    }
  }
  return { ...(await measure(runtime, true)), changed }
}
