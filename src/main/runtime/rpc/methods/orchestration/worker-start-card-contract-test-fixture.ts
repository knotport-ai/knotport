import { afterEach, vi } from 'vitest'
import { createOrchestrationRpcHarness } from './rpc-test-harness'
import { setStructuredAgentSessionHost } from '../../../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { QueuedMessageTestRig } from '../../../../native-chat/agent-session-wire/host/testing/structured-agent-session-queued-message-rig.test-fixture'
import { testKnotportSessionId } from '../../../../../shared/agent-session/identity/knotport-session-address-test-fixture'

export const h = createOrchestrationRpcHarness()

export const COORD = testKnotportSessionId('start-card-caller')

export const WORKER = testKnotportSessionId('start-card-worker')

let rig: QueuedMessageTestRig | undefined

afterEach(async () => {
  setStructuredAgentSessionHost(null)
  await rig?.dispose()
  rig = undefined
  h.cleanup()
  vi.restoreAllMocks()
})

export const fixture = {
  get rig() {
    return rig
  },
  set rig(value: typeof rig) {
    rig = value
  }
}
