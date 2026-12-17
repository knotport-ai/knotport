import type { AcpSessionStore } from '../../launch/acp-launch-contract'
import type { StructuredAgentSessionAcquireInput } from '../../../native-chat/agent-session-wire/providers/structured-agent-session-adapter'
import type { AcpLoadHistory } from '../../history/acp-history-replay'
import type { AcpStructuredLane } from '../../journal/acp-structured-lane'
import type { AcpStructuredLaunch } from '../../launch/acp-structured-launch-resolution'
import type { AcpStructuredOptions } from '../../options/acp-structured-options'
import type { AcpRelayedProcess } from '../../process/acp-kept-agent'
import type { keptAcpLaunchPermission } from '../../process/acp-kept-launch-permission'
import type { AcpStructuredConnection } from '../../process/acp-structured-connection'
import type { AcpStructuredPrompts } from '../../requests/acp-structured-prompts'
import type { acpSharedToolLaunch } from '../acp-shared-tool-launch'
import type { AcpStructuredSessionAdapterDeps } from '../acp-structured-session-adapter-deps'
import type { AcpStructuredChild } from '../children/acp-structured-child'
import type { AcpSharedServerPool } from '../../shared-server/acp-shared-server-pool'
type SpawnSlot = {
  lane: AcpStructuredLane | null
  reattaching: boolean
  history: AcpLoadHistory | null
  disposeChildObserver?: () => void
}
export type AcpSpawnInput = {
  deps: AcpStructuredSessionAdapterDeps
  acquire: StructuredAgentSessionAcquireInput
  run: StructuredAgentSessionAcquireInput
  launch: AcpStructuredLaunch
  sessionId: string
  now: () => number
  abandoned: () => boolean
  closedBeforeSpawn: () => void
  slot: SpawnSlot
  whenLane: (deliver: () => void) => void
  options: AcpStructuredOptions
  prompts: AcpStructuredPrompts
  getSession: () => AcpStructuredChild | null
  onConnectionLost: (session: AcpStructuredChild | null, error: Error) => void
  onExit: (session: AcpStructuredChild | null) => void
  track: (
    connection: AcpStructuredConnection,
    launch: AcpStructuredLaunch,
    release?: () => void
  ) => void
  sharedServers?: AcpSharedServerPool
}
export type AcpSpawnResult = {
  store?: AcpSessionStore
  connection: AcpStructuredConnection
  relayed: AcpRelayedProcess | null
  sharedTools: ReturnType<ReturnType<typeof acpSharedToolLaunch>['take']>
  launchPermission: Awaited<ReturnType<typeof keptAcpLaunchPermission>>
  releaseSpawnWindow: () => void
}
