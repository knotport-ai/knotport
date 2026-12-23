import { parentPort } from 'node:worker_threads'
import { installWorkerSendLedger } from '../../worker-threads/worker-send-ledger'
import { DocumentDrafts } from './document-drafts'
import type {
  DocumentDraftsRequest,
  DocumentDraftsResponse
} from './document-drafts-worker-protocol'

installWorkerSendLedger('knotport-document-drafts')

let opened: { path: string; store: DocumentDrafts } | null = null

export function closeDocumentDrafts(): void {
  opened?.store.close()
  opened = null
}

async function storeFor(path: string): Promise<DocumentDrafts> {
  if (opened?.path !== path) {
    closeDocumentDrafts()
    opened = { path, store: await DocumentDrafts.open(path) }
  }
  return opened.store
}

function run(store: DocumentDrafts, request: DocumentDraftsRequest): unknown {
  switch (request.operation) {
    case 'load':
      return store.load(...request.args)
    case 'listCached':
      return store.listCached(...request.args)
    case 'enqueue':
      return store.enqueue(...request.args)
    case 'prepare':
      return store.prepare(...request.args)
    case 'checkpoint':
      return store.checkpoint(...request.args)
    case 'removeCheckpoint':
      return store.removeCheckpoint(...request.args)
    case 'discard':
      return store.discard(...request.args)
    case 'suspendCheckpoints':
      return store.suspendCheckpoints(...request.args)
    case 'confirmAccess':
      return store.confirmAccess(...request.args)
    case 'clearAccount':
      return store.clearAccount(...request.args)
  }
}

/** One request at a time: the client serializes calls through its queue. */
export async function handleDocumentDraftsRequest(
  request: DocumentDraftsRequest
): Promise<DocumentDraftsResponse> {
  try {
    return { id: request.id, ok: true, value: run(await storeFor(request.path), request) }
  } catch (error) {
    return {
      id: request.id,
      ok: false,
      error: error instanceof Error ? error.message : String(error)
    }
  }
}

const port = parentPort
if (port) {
  port.on('message', (request: DocumentDraftsRequest) => {
    void handleDocumentDraftsRequest(request).then((response) => port.postMessage(response))
  })
  port.on('close', closeDocumentDrafts)
}
