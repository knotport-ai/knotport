import {
  parseKnotportSessionAddress,
  type KnotportSessionId
} from '../../../../../shared/agent-session/identity/knotport-session-address'
import { structuredWorkerKnotportSessionIdForIncarnation } from '../../terminal-authority/structured-sessions/structured-worker-identity'
import { canonicalKnotportSessionId } from './canonical-knotport-session-id'

/** Resolve structured incarnations or chat addresses to bare session ids; PTYs have none. */
export function dispatchAssigneeKnotportSessionId(assignee: {
  handle: string
  processIncarnation: string | null | undefined
}): KnotportSessionId | null {
  const knotportSessionId =
    structuredWorkerKnotportSessionIdForIncarnation(assignee.processIncarnation) ??
    parseKnotportSessionAddress(assignee.handle)
  return knotportSessionId === null ? null : canonicalKnotportSessionId(knotportSessionId)
}
