import { useEffect } from 'react'
import type { GitUpstreamStatus } from '../../../../../../shared/git/status/git-status-types'
import type { SourceControlWorktreeOperationState } from '../panel/use-worktree-operation-state'
import type { KnotportRebaseMarker } from '../panel/worktree-operation-store'
import {
  knotportRebaseMarkerIsRetired,
  knotportRebaseMarkerMatches
} from './knotport-rebase-marker'

/** After Knotport's own rebase, hide Pull/Sync/FF/Push while the branch still diverges from the same tip. */
export function useKnotportRebaseMarker({
  branchName,
  operationStore,
  knotportRebase,
  remoteStatus
}: {
  branchName: string
  operationStore: SourceControlWorktreeOperationState['operationStore']
  knotportRebase: KnotportRebaseMarker | null
  remoteStatus: GitUpstreamStatus | undefined
}): boolean {
  const applies =
    knotportRebase !== null && knotportRebaseMarkerMatches(knotportRebase, branchName, remoteStatus)
  const retired =
    knotportRebase !== null &&
    knotportRebaseMarkerIsRetired(knotportRebase, branchName, remoteStatus)
  // Readings right after the rebase are still pre-rebase ones; only a seen match arms mismatch retirement.
  const promote = applies && knotportRebase?.state === 'done'
  const matchedBehind = remoteStatus?.behind
  useEffect(() => {
    const current = operationStore.getState().knotportRebase
    if (retired) {
      operationStore.setState({ knotportRebase: null })
    } else if (promote && current) {
      operationStore.setState({
        knotportRebase: { ...current, state: 'active', behind: matchedBehind }
      })
    }
  }, [matchedBehind, operationStore, promote, retired])
  return applies && !retired
}
