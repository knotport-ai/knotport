// A bot or worker that names files on this host gets only what its own guard lets it read; the owner's
// own terminal and window name any file but a guard secret.
import type { SessionCapabilityTokenPayload } from '../../../security/session-capability-token'
import { recordedSessionReadScope, sharedTempReadRoots } from '../../../security/session-read-scope'
import type { HostPathAccess } from '../../../native-chat/agent-session-attachments/agent-session-attachment-path-copy'
import { readAgentSessionRecordStore } from '../../orchestration/addressing/session-lineage/structured-session-lineage'

export function agentCallerHostPathAccess(
  principal: SessionCapabilityTokenPayload | undefined
): HostPathAccess {
  if (!principal) {
    return {}
  }
  const recorded = recordedSessionReadScope(principal.sessionId)
  if (recorded) {
    return { readScope: recorded }
  }
  // A launch shared by several chats records none; its folder is one every server it runs on grants.
  const launched = readAgentSessionRecordStore()?.getRecord(principal.sessionId)?.launchDirectory
  return {
    readScope: {
      kind: 'roots',
      roots: launched ? [launched, ...sharedTempReadRoots()] : [],
      denied: []
    }
  }
}
