import { randomUUID } from 'node:crypto'
import { Buffer } from 'node:buffer'
import type { AccountId } from '../../shared/conversations/people'
import type {
  ScopedHostTargetKind,
  ScopedWorkspaceRequest,
  ScopedWorkspaceRequestPayload,
  ScopedWorkspaceResult
} from '../../shared/conversations/collaboration-workspace-wire'
import { scopeForShareAction } from '../../shared/conversations/collaboration-workspace-wire'
import { getDiskBaselineSignature } from '../../shared/file-write/disk-baseline-signature'
import { parseP2pEndpointId, type P2pEndpointId } from '../../shared/p2p/p2p-endpoint'
import { confineSharedWorkspacePath, folderIdentity } from '../bots/team-share/bot-share-folder'
import type { BotHostRegistration } from '../bots/shared-groups/bot-host-registration'
import type { P2pPrivateService } from '../p2p/p2p-private-service'
import { queueP2pScopedBotRun } from '../p2p/p2p-runtime'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
import type { CollaborationWorkspaceTargets } from './collaboration-workspace-targets'
import type { WithSyncAuth } from './people-account-ops'
import type { CollaborationShareScope } from '../../shared/conversations/collaboration-wire'

const REQUEST_LIFETIME_MS = 15_000
const FILE_LIMIT = 256 * 1024
const UNAVAILABLE = { kind: 'unavailable' } as const
type Pending = {
  peer: P2pEndpointId
  shareId: string
  finish: (result: ScopedWorkspaceResult) => void
}

export class CollaborationWorkspaceTransport {
  readonly grantChanges = new EventTarget()
  private service: P2pPrivateService | null = null
  private stop: (() => void) | null = null
  private readonly pending = new Map<string, Pending>()

  constructor(
    private readonly account: () => AccountId | null,
    private readonly withAuth: WithSyncAuth,
    private readonly host: Pick<
      BotHostRegistration,
      'checkCollaborationShare' | 'recordCollaborationOutput'
    >,
    private readonly targets: CollaborationWorkspaceTargets,
    private readonly runtime: () => Pick<
      KnotportRuntimeService,
      'readMobileFile' | 'readFileExplorerDir' | 'writeFileExplorerFile'
    > | null
  ) {}

  bind(service: P2pPrivateService | null): void {
    this.stop?.()
    for (const request of this.pending.values()) {
      request.finish(UNAVAILABLE)
    }
    this.service = service
    this.stop =
      service?.onPayload(({ peerEndpointId, payload }) => {
        if (payload.type === 'p2p.collaboration.workspace.result') {
          const request = this.pending.get(payload.requestId)
          if (request?.peer === peerEndpointId && request.shareId === payload.shareId) {
            request.finish(payload.result)
          }
        } else if (payload.type === 'p2p.collaboration.workspace.request') {
          void this.answer(service, peerEndpointId, payload)
        }
      }) ?? null
  }

  async call(
    peer: P2pEndpointId,
    shareId: string,
    targetId: string,
    targetKind: ScopedHostTargetKind,
    request: ScopedWorkspaceRequest
  ): Promise<ScopedWorkspaceResult> {
    const service = this.service
    if (
      !service ||
      this.pending.size >= 16 ||
      (await service.getStatusLive(peer)).activeTransport === 'offline_queued'
    ) {
      return UNAVAILABLE
    }
    const requestId = randomUUID()
    const deadline = Date.now() + REQUEST_LIFETIME_MS
    return await new Promise((resolve) => {
      const finish = (result: ScopedWorkspaceResult): void => {
        clearTimeout(timer)
        this.pending.delete(requestId)
        resolve(result)
      }
      const timer = setTimeout(() => finish(UNAVAILABLE), REQUEST_LIFETIME_MS)
      timer.unref()
      this.pending.set(requestId, { peer, shareId, finish })
      void service
        .sendTypedPayload(peer, {
          type: 'p2p.collaboration.workspace.request',
          requestId,
          shareId,
          targetId,
          targetKind,
          deadline,
          request
        })
        .then(
          (sent) => {
            if (!sent.delivered) {
              finish(UNAVAILABLE)
            }
          },
          () => finish(UNAVAILABLE)
        )
    })
  }

  private async answer(
    service: P2pPrivateService,
    peer: P2pEndpointId,
    payload: ScopedWorkspaceRequestPayload
  ): Promise<void> {
    const endpoint = parseP2pEndpointId(peer)
    const account = this.account()
    const connected = () => this.service === service && this.account() === account
    const isCurrent = () => connected() && Date.now() < payload.deadline
    if (
      !account ||
      endpoint.kind !== 'person' ||
      payload.deadline > Date.now() + REQUEST_LIFETIME_MS + 2000 ||
      !isCurrent()
    ) {
      return
    }
    const result = await this.perform(
      account,
      endpoint.entityId,
      peer,
      payload,
      isCurrent,
      connected
    ).catch(() => UNAVAILABLE)
    if (isCurrent()) {
      await service
        .sendTypedPayload(peer, {
          type: 'p2p.collaboration.workspace.result',
          requestId: payload.requestId,
          shareId: payload.shareId,
          result
        })
        .catch(() => {})
    }
  }

  private async perform(
    account: AccountId,
    recipient: string,
    peer: P2pEndpointId,
    payload: ScopedWorkspaceRequestPayload,
    isCurrent: () => boolean,
    connected: () => boolean
  ): Promise<ScopedWorkspaceResult> {
    const { request, shareId, targetId, targetKind } = payload
    const requiredKind = request.action === 'run' ? 'bot' : 'workspace'
    if (request.action !== 'publish' && targetKind !== requiredKind) {
      return UNAVAILABLE
    }
    const check = async (scope: CollaborationShareScope, current = isCurrent): Promise<boolean> => {
      const result = await this.withAuth((auth) =>
        this.host.checkCollaborationShare(
          auth,
          account,
          {
            scope,
            recipientAccountId: recipient,
            shareId,
            targetId,
            targetKind
          },
          current
        )
      ).catch(() => null)
      return result?.status === 'ok' && current()
    }
    if (!(await check(scopeForShareAction(request.action)))) {
      return UNAVAILABLE
    }
    if (request.action === 'run') {
      return queueP2pScopedBotRun({
        peerEndpointId: peer,
        botId: targetId,
        operationId: request.operationId,
        prompt: request.prompt,
        reauthorize: () => (connected() ? check('run_bot', connected) : Promise.resolve(false)),
        subscribeGrantChanges: (listener) => {
          this.grantChanges.addEventListener('change', listener)
          return () => this.grantChanges.removeEventListener('change', listener)
        }
      })
        ? { kind: 'run_requested' }
        : UNAVAILABLE
    }
    if (request.action === 'publish') {
      const { operationId, spaceId, fileId, revisionId } = request
      const result = await this.withAuth((auth) =>
        this.host.recordCollaborationOutput(
          auth,
          account,
          {
            operationId,
            shareId,
            targetId,
            targetKind,
            recipientAccountId: recipient,
            spaceId,
            fileId,
            revisionId
          },
          isCurrent
        )
      )
      return result.status === 'ok' && isCurrent() ? { kind: 'published' } : UNAVAILABLE
    }
    const runtime = this.runtime()
    if (
      !runtime ||
      request.path.includes('\\') ||
      request.path.split('/').some((part) => part.toLowerCase() === '.git')
    ) {
      return UNAVAILABLE
    }
    const target = await this.targets.resolve(targetId, account)
    if (!target) {
      return UNAVAILABLE
    }
    const confined = await confineSharedWorkspacePath(target.path, request.path)
    const stillConfined = async () => {
      const next = await confineSharedWorkspacePath(target.path, request.path)
      return (
        isCurrent() &&
        next?.relativePath === request.path &&
        next.realRoot === confined?.realRoot &&
        (await folderIdentity(next.realRoot)) === target.identity
      )
    }
    if (confined?.relativePath !== request.path || !(await stillConfined())) {
      return UNAVAILABLE
    }
    switch (request.action) {
      case 'list': {
        const entries = await runtime.readFileExplorerDir(target.selector, request.path, {
          followSymlinks: false
        })
        return (await stillConfined()) && (await check('view'))
          ? {
              kind: 'entries',
              entries: entries
                .filter((entry) => !entry.isSymlink && entry.name.toLowerCase() !== '.git')
                .slice(0, 1000)
                .map((entry) => ({ name: entry.name, directory: entry.isDirectory }))
            }
          : UNAVAILABLE
      }
      case 'read': {
        const { content, byteLength, truncated } = await runtime.readMobileFile(
          target.selector,
          request.path
        )
        if (
          truncated ||
          byteLength > FILE_LIMIT ||
          !(await stillConfined()) ||
          !(await check('view'))
        ) {
          return UNAVAILABLE
        }
        const writable = await check('edit_files')
        const signature = getDiskBaselineSignature(content)
        return isCurrent() ? { kind: 'text', text: content, signature, writable } : UNAVAILABLE
      }
      case 'write': {
        if (
          Buffer.byteLength(request.text) > FILE_LIMIT ||
          !(await check('edit_files')) ||
          !(await stillConfined())
        ) {
          return UNAVAILABLE
        }
        const saved = await runtime.writeFileExplorerFile(
          target.selector,
          request.path,
          request.text,
          undefined,
          undefined,
          'local',
          {
            expectedSignature: request.signature,
            requireLosslessUtf8: true
          }
        )
        return saved.ok
          ? { kind: 'saved', signature: getDiskBaselineSignature(request.text) }
          : { kind: 'conflict' }
      }
    }
  }
}
