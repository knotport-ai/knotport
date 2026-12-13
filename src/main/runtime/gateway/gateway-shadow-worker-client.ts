import { spawnWorkerThread } from '../../worker-threads/worker-thread-spawn'
import {
  currentWorkerEntryLayout,
  resolveWorkerThreadEntryPath
} from '../../worker-threads/worker-thread-entry-path'
import { WorkerThreadRequestQueue } from '../../worker-threads/worker-thread-request-queue'
import type { WorkerThreadFactory } from '../../worker-threads/worker-thread-transport'
import {
  GATEWAY_SHADOW_WORKER_MODE,
  type GatewayWorkerOperation,
  type GatewayWorkerOperations,
  type GatewayWorkerRequest,
  type GatewayWorkerResponse
} from './gateway-shadow-worker-protocol'

export class GatewayShadowWorkerClient {
  private readonly queue: WorkerThreadRequestQueue<GatewayWorkerRequest, GatewayWorkerResponse>

  constructor(path: string, factory?: WorkerThreadFactory) {
    this.queue = new WorkerThreadRequestQueue({
      factory:
        factory ??
        (() =>
          spawnWorkerThread(
            resolveWorkerThreadEntryPath(
              currentWorkerEntryLayout(__dirname),
              'orchestration-reader-entry.js'
            ),
            {
              name: 'knotport-gateway-shadow',
              workerData: { mode: GATEWAY_SHADOW_WORKER_MODE, path }
            }
          )),
      idleTeardownMs: 60_000,
      maxConsecutiveDeaths: 2,
      awaitRetirement: true,
      queueCap: { maxQueuedCalls: 32, describeFull: () => 'too many gateway shadow requests' },
      createUnavailableError: (message) => new Error(message),
      describeTimeout: () => 'the gateway shadow worker timed out',
      describeExit: () => 'the gateway shadow worker exited',
      describeCrashLoop: () => 'the gateway shadow worker stopped after repeated failures',
      onUnavailable: () => {}
    })
  }

  async call<K extends GatewayWorkerOperation>(
    operation: K,
    ...args: GatewayWorkerOperations[K]['args']
  ): Promise<GatewayWorkerOperations[K]['value']> {
    const response = await this.queue.dispatch(
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the same K selects the operation and its argument tuple.
      (id) => ({ id, operation, args }) as GatewayWorkerRequest,
      10_000
    )
    if (!response.ok) {
      throw new Error('The gateway shadow could not complete its operation')
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the queue matches the response id to this operation.
    return response.value as GatewayWorkerOperations[K]['value']
  }

  close(): void {
    this.queue.dispose()
  }
}
