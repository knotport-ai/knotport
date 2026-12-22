// The Project consensus an agent starts its work with. Only for agents on this computer: consensus
// never travels to a paired one.
import { join } from 'node:path'
import { parseKnotportSessionAddress } from '../../shared/agent-session/identity/knotport-session-address'
import type { ConsensusIndex } from '../../shared/collab/consensus-render'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
import { readAgentSessionRecordStore } from '../runtime/orchestration/addressing/session-lineage/structured-session-lineage'
import { collabServiceOf } from './collab-runtime'
import { atomicWriteConsensusFile, CONSENSUS_MARKDOWN_FILE } from './consensus-ledger-io'

/** The checkout a worker's terminal or chat works in; null when it is not on this computer. */
function worktreeOfWorker(runtime: KnotportRuntimeService, handle: string): string | null {
  const authority = runtime.getOrchestrationDispatchAuthority(handle)
  if (authority) {
    return authority.hostScope.kind === 'local' ? authority.worktreeId : null
  }
  const sessionId = parseKnotportSessionAddress(handle)
  const record = sessionId ? readAgentSessionRecordStore()?.getRecord(sessionId) : null
  return record?.location.workspaceId ?? null
}

/** Undefined when nothing is agreed, and when it cannot be read: a brief never waits on it. */
export function readActiveConsensusForWorker(
  runtime: KnotportRuntimeService,
  handle: string | null | undefined
): ConsensusIndex | undefined {
  try {
    const worktreeId = handle ? worktreeOfWorker(runtime, handle) : null
    return worktreeId ? collabServiceOf(runtime).indexForWorktree(worktreeId) : undefined
  } catch (error) {
    console.warn('[collab] a brief left out consensus it could not read', error)
    return undefined
  }
}

/** Puts the current `CONSENSUS.md` of a bot's Project in the chat folder its turn works in. Returns
 *  where it is, or null when the Project has none. */
export function copyConsensusToScope(
  runtime: KnotportRuntimeService,
  projectId: string,
  scopeDir: string
): string | null {
  try {
    const markdown = collabServiceOf(runtime).markdownForProject(projectId)
    if (markdown === null) {
      return null
    }
    atomicWriteConsensusFile(scopeDir, CONSENSUS_MARKDOWN_FILE, markdown)
    return join(scopeDir, CONSENSUS_MARKDOWN_FILE)
  } catch (error) {
    console.warn('[collab] a chat turn left out consensus it could not read', error)
    return null
  }
}
