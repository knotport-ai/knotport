import type { MessagePort } from 'node:worker_threads'
import { installWorkerSendLedger } from '../../worker-threads/worker-send-ledger'
import { isGatewayDispatchAnnouncement, readGatewayOrchestration } from './gateway-shadow-sources'
import { readGatewayBotItems } from './gateway-bot-item-source'
import { GatewayShadowStore } from './gateway-shadow-store'
import { gatewayAlertsEnabled } from './gateway-switches'
import type {
  GatewayWorkerOperations,
  GatewayWorkerOperation,
  GatewayWorkerRequest,
  GatewayWorkerResponse
} from './gateway-shadow-worker-protocol'

export function installGatewayShadowWorker(port: MessagePort, path: string): void {
  installWorkerSendLedger('knotport-gateway-shadow')
  const store = new GatewayShadowStore(path, undefined, gatewayAlertsEnabled())

  type Value = GatewayWorkerOperations[GatewayWorkerOperation]['value']
  function run(request: GatewayWorkerRequest): Value | Promise<Value> {
    switch (request.operation) {
      case 'orchestration':
        return readGatewayOrchestration(...request.args)
      case 'botItems':
        return readGatewayBotItems(...request.args)
      case 'reconcile':
        return store.reconcile(...request.args)
      case 'recordInformation':
        return store.recordInformation(...request.args)
      case 'snapshot':
        return store.snapshot()
      case 'eventsAfter':
        return store.eventsAfter(...request.args)
      case 'claimCommand':
        return store.claimCommand(...request.args)
      case 'finishCommand':
        return store.finishCommand(...request.args)
      case 'decisionResolution':
        return store.decisionResolution(...request.args)
      case 'tracksSession':
        return store.tracksSession(...request.args)
      case 'runningTasks':
        return store.runningTasks()
      case 'pendingAlerts':
        return store.alerts.pending(...request.args)
      case 'acknowledgeAlert':
        return store.alerts.acknowledge(...request.args)
      case 'settleTask':
        return store.settleTask(...request.args)
      case 'dispatchAnnouncement':
        return isGatewayDispatchAnnouncement(...request.args)
    }
  }

  port.on('message', (request: GatewayWorkerRequest) => {
    void (async () => {
      // The client has one operation in flight. A reply is sent only after a write commits.
      try {
        const value = await run(request)
        port.postMessage({ id: request.id, ok: true, value } satisfies GatewayWorkerResponse)
      } catch {
        port.postMessage({ id: request.id, ok: false } satisfies GatewayWorkerResponse)
      }
    })()
  })
  port.on('close', () => store.close())
}
