import type { KnotportRuntimeService } from '../knotport-runtime'
import type { KnotportRuntimeRpcServer } from '../rpc/server/runtime-rpc'
import type { PushRegisterThrottle } from './push-register-throttle'
import type { PushGatewayClient } from './push-gateway-client'
import type { ExecutionHostPushCoverage } from './push-burst-slots'

export type DesktopPushServiceOptions = {
  runtime: KnotportRuntimeService
  runtimeRpc: KnotportRuntimeRpcServer
  gatewayUrl: string
  /** Inject a gateway client for tests. */
  client?: PushGatewayClient
  /** Inject outbox backoff scheduling for tests. */
  scheduleRetry?: (run: () => void, delayMs: number) => void
  /** Inject the per-device registration bucket for tests. */
  registerThrottle?: PushRegisterThrottle
  /** Asks a mirrored session's execution host which of this host's phones it pushes itself. */
  coverage?: ExecutionHostPushCoverage
}
