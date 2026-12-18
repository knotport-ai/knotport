import type { StructuredAgentSessionAcquireInput } from '../../native-chat/agent-session-wire/providers/structured-agent-session-adapter'
import type { StructuredAgentSessionAtRestCommands } from '../../native-chat/agent-session-wire/options/structured-agent-session-at-rest-commands'
import type { PiRpcResolvedLaunch } from './launch/rpc-launch-resolution'
import type { PiRpcSessionDeps } from './rpc-session'

export type PiRpcSessionAdapterDeps = PiRpcSessionDeps & {
  resolveLaunch: (
    input: Pick<StructuredAgentSessionAcquireInput, 'identity' | 'spawnToken' | 'permissionMode'>
  ) => Promise<PiRpcResolvedLaunch>
  readProcessStartTime?: (pid: number) => Promise<number | null>
  atRestCommands?: StructuredAgentSessionAtRestCommands
}
