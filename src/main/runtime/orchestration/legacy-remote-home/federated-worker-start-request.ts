import type { OrchestrationEntryCaller } from '../addressing/orchestration-caller-identity'
import type { RpcCallerScope } from '../../rpc/callers/rpc-caller-scope'
import type { KnotportRuntimeService } from '../../knotport-runtime'
import type { OrchestrationDb } from '../db/orchestration-db'
import type { WorkerStartInput } from '../../rpc/methods/orchestration/worker/start/worker-start-input'
import type { WorkerStartMutation } from '../../rpc/methods/orchestration/worker/start/worker-start-mutation'
import type { CoordinatorChatPermission } from '../../rpc/methods/orchestration/worker/start/worker-chat-permission'

export type FederatedWorkerStartRequest = {
  params: WorkerStartInput
  runtime: KnotportRuntimeService
  db: OrchestrationDb
  /** Called only once preflight passes, so a refused start binds no new Run. */
  bindRunId: () => string
  task?: { id: string; spec: string; status: string }
  taskDeps: string[] | undefined
  orchestrationMutation?: WorkerStartMutation
  /** The coordinator's resolved session, when it is one; recorded as the Dispatch creator. */
  callerSession?: OrchestrationEntryCaller
  /** Who the call came from (`startingDispatchCreator`): whose work this worker is. */
  callerScope?: RpcCallerScope
  /** Coordinator's snapshotted permission ceiling so remote workers cannot escalate. */
  parentPermission?: CoordinatorChatPermission
}
