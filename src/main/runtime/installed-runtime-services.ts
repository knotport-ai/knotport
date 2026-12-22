// Services that sit above the runtime but are reached from below it; each registers itself here once
// the runtime is built.
import { installCollabService } from '../collab/collab-runtime'
import { installWorkerProviderFailover } from '../providers/failover/worker-provider-failover-registry'
import { installRuntimeApprovedWrites } from './approved-write-runtime'
import type { KnotportRuntimeService } from './knotport-runtime'

export function installRuntimeServices(runtime: KnotportRuntimeService): void {
  installWorkerProviderFailover(runtime)
  installCollabService(runtime)
  installRuntimeApprovedWrites(runtime)
}
