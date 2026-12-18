import type { AgentSessionExecutionLocation } from '../../../../../shared/agent-session/lifecycle/agent-session-record'
import type { StructuredAgentSessionHostDeps } from '../structured-agent-session-host-types'
import type { hostTestAttachParams } from './structured-agent-session-host-test-data.test-fixture'
import type { QueuedRigProviderOptions } from './structured-agent-session-queued-message-rig-provider.test-fixture'

export type QueuedMessageRigOptions = QueuedRigProviderOptions & {
  sessionId?: string
  legacyInputs?: true
  idleSweep?: StructuredAgentSessionHostDeps['idleSweep']
  now?: () => number
  /** Teardown records its restart offers, which `restartOffers` lists. */
  recoveryCapsule?: true
  location?: AgentSessionExecutionLocation
  /** Defaults to indeterminate. */
  probeOwner?: StructuredAgentSessionHostDeps['probeOwner']
  onRequestFailure?: StructuredAgentSessionHostDeps['onRequestFailure']
  usageLimitAutoContinue?: StructuredAgentSessionHostDeps['usageLimitAutoContinue']
  /** Other host hooks a case sets, such as its turn context or queued-message gates. */
  hostDeps?: Partial<StructuredAgentSessionHostDeps>
  attach?: Parameters<typeof hostTestAttachParams>[1]
}
