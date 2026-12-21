import path from 'node:path'
import { BrowserWindow, dialog, ipcMain, shell, webContents } from 'electron'
import {
  COLLABORATION_CHANGED_CHANNEL,
  COLLABORATION_REQUEST_CHANNEL,
  CollaborationCollection,
  CollaborationShareWire,
  collaborationRoute,
  type CollaborationChange,
  type CollaborationResult
} from '../../shared/conversations/collaboration-wire'
import { mainSessionFetch } from '../network/main-session-fetch'
import {
  collaborationCloudClient,
  collaborationFailure
} from '../people/collaboration-cloud-client'
import type { WithSyncAuth } from '../people/people-account-ops'
import type { AccountId } from '../../shared/conversations/people'
import type { CollaborationWorkspaceTargets } from '../people/collaboration-workspace-targets'
import { CollaborationLocalFiles } from './collaboration-local-files'
import { createCollaborationTransfers } from '../people/collaboration-file-transfers'
import { getProfileUserDataPath } from '../knotport-profiles/profile-storage-paths'
import { botOutputStagingRoot, createBotOutputHost } from './collaboration-bot-output-host'
import {
  ScopedWorkspaceRequest,
  scopeForShareAction
} from '../../shared/conversations/collaboration-workspace-wire'
import type { CollaborationWorkspaceTransport } from '../people/collaboration-workspace-transport'
import { formatAccountP2pEndpointId } from '../p2p/p2p-runtime'
import { isTrustedUIRenderer, isTrustedUIRendererMainFrame } from './ui'

const collectionNames: CollaborationChange['collections'] = [
  'spaces',
  'invitations',
  'files',
  'documents',
  'shares',
  'activity'
]

export function registerCollaborationHandlers(
  withAuth: WithSyncAuth,
  account: () => AccountId | null,
  workspaceTargets?: CollaborationWorkspaceTargets,
  workspaceTransport?: CollaborationWorkspaceTransport
) {
  const call = collaborationCloudClient(mainSessionFetch)
  const files = new CollaborationLocalFiles()
  const cacheRoot = (): string => path.join(getProfileUserDataPath(), 'collaboration-cache')
  const transfers = createCollaborationTransfers({
    fetch: mainSessionFetch,
    cacheRoot,
    chooseSavePath: async (senderId, name) => {
      const sender = webContents.fromId(senderId)
      const parent = sender ? BrowserWindow.fromWebContents(sender) : null
      const options = { defaultPath: name }
      const result = parent
        ? await dialog.showSaveDialog(parent, options)
        : await dialog.showSaveDialog(options)
      return result.canceled || !result.filePath ? null : result.filePath
    },
    openPath: (filePath) => shell.openPath(filePath)
  })
  const botOutputs = createBotOutputHost({
    call,
    withAuth,
    account,
    transfers,
    stagingRoot: () => botOutputStagingRoot(cacheRoot()),
    broadcast: (accountId) => broadcast(accountId, ['botOutputs'])
  })
  let accountEpoch = 0
  let generation = 0

  const broadcast = (
    accountId: string | null,
    collections: CollaborationChange['collections']
  ): void => {
    const notice: CollaborationChange = { accountId, generation: ++generation, collections }
    for (const window of BrowserWindow.getAllWindows()) {
      if (isTrustedUIRenderer(window.webContents)) {
        window.webContents.send(COLLABORATION_CHANGED_CHANNEL, notice)
      }
    }
  }

  /** Local operations beside main's file transfers: Open a revision, and bot outputs. */
  async function runLocal(
    operation: string,
    input: Record<string, unknown>,
    ctx: { accountId: string; senderId: number; withAuth: WithSyncAuth }
  ): Promise<CollaborationResult<unknown> | null> {
    const handled = await botOutputs.run(operation, input, ctx)
    if (handled || (operation !== 'files.open' && operation !== 'files.preview')) {
      return handled
    }
    const revision = {
      spaceId: String(input.spaceId),
      fileId: String(input.fileId),
      revisionId: String(input.revisionId)
    }
    return operation === 'files.preview'
      ? transfers.preview(ctx, revision)
      : transfers.open(ctx, revision)
  }

  ipcMain.handle(
    COLLABORATION_REQUEST_CHANNEL,
    async (event, operation: unknown, input: unknown) => {
      if (!isTrustedUIRendererMainFrame(event)) {
        return collaborationFailure('FORBIDDEN', 403)
      }
      const route = collaborationRoute(operation)
      const values = route?.input.safeParse(input)
      if (!route || !values?.success) {
        return collaborationFailure('INVALID_REQUEST', 400)
      }
      const accountId = account()
      const epoch = accountEpoch
      if (accountId === null) {
        return collaborationFailure('COLLABORATION_UNAVAILABLE', 501)
      }
      const isCurrent = (): boolean => accountEpoch === epoch && account() === accountId
      try {
        if (
          operation === 'shares.workspace' &&
          workspaceTransport &&
          'shareId' in values.data &&
          'request' in values.data
        ) {
          const { shareId } = values.data
          const request = ScopedWorkspaceRequest.parse(values.data.request)
          const read = collaborationRoute('shares.get')
          if (!read) {
            return collaborationFailure('COLLABORATION_UNAVAILABLE', 501)
          }
          const reply = await withAuth((auth) => call(auth, read, { shareId }))
          const share =
            reply.status === 'ok' && reply.value.ok
              ? CollaborationShareWire.safeParse(reply.value.value).data
              : null
          const expectedKind =
            request.action === 'run' ? 'bot' : request.action === 'publish' ? null : 'workspace'
          if (
            !share ||
            !isCurrent() ||
            share.recipientAccountId !== accountId ||
            share.state !== 'accepted' ||
            share.targetKind === 'artifact' ||
            (expectedKind !== null && share.targetKind !== expectedKind) ||
            !share.effectiveScopes.includes(scopeForShareAction(request.action))
          ) {
            return collaborationFailure('FORBIDDEN', 403)
          }
          const result = await workspaceTransport.call(
            formatAccountP2pEndpointId(share.issuer.id),
            share.shareId,
            share.targetId,
            share.targetKind,
            request
          )
          return isCurrent()
            ? { ok: true, value: result }
            : collaborationFailure('ACCOUNT_CHANGED', 409)
        }
        if (operation === 'files.select') {
          return await files.select(event.sender, accountId, isCurrent)
        }
        if (
          operation === 'files.upload' &&
          'spaceId' in values.data &&
          typeof values.data.spaceId === 'string' &&
          'selectionHandle' in values.data &&
          typeof values.data.selectionHandle === 'string' &&
          'uploadId' in values.data &&
          typeof values.data.uploadId === 'string'
        ) {
          const { spaceId, uploadId, selectionHandle } = values.data
          const result = await withAuth((auth) =>
            files.upload(
              { spaceId, uploadId, selectionHandle },
              auth,
              event.sender,
              accountId,
              isCurrent
            )
          )
          return result.status === 'ok' && isCurrent()
            ? result.value
            : collaborationFailure('COLLABORATION_UNAVAILABLE', 501)
        }
        if (
          (operation === 'files.download' || operation === 'files.downloadDraft') &&
          'spaceId' in values.data
        ) {
          const input = values.data
          const base = `/spaces/${input.spaceId}/files`
          const fileId = 'fileId' in input && typeof input.fileId === 'string' ? input.fileId : null
          const revisionId =
            'revisionId' in input && typeof input.revisionId === 'string' ? input.revisionId : null
          const uploadId =
            'uploadId' in input && typeof input.uploadId === 'string' ? input.uploadId : null
          const target =
            operation === 'files.download' && fileId && revisionId
              ? {
                  transferId: revisionId,
                  path: [base, fileId, 'revisions', revisionId, 'content'].join('/')
                }
              : operation === 'files.downloadDraft' && uploadId
                ? { transferId: uploadId, path: [base, 'uploads', uploadId, 'content'].join('/') }
                : null
          if (!target) {
            return collaborationFailure('INVALID_REQUEST', 400)
          }
          const name = 'name' in input && typeof input.name === 'string' ? input.name : undefined
          const result = await withAuth((auth) =>
            files.download(target.path, target.transferId, name, auth, event.sender, isCurrent)
          )
          return result.status === 'ok' && isCurrent()
            ? result.value
            : collaborationFailure('COLLABORATION_UNAVAILABLE', 501)
        }
        if (
          operation === 'shares.prepareWorkspace' &&
          workspaceTargets &&
          'workspaceId' in values.data &&
          typeof values.data.workspaceId === 'string'
        ) {
          const workspaceId = values.data.workspaceId
          const prepared = await withAuth((auth) =>
            workspaceTargets.prepare(auth, accountId, workspaceId, isCurrent)
          )
          return prepared.status === 'ok' && isCurrent()
            ? { ok: true, value: prepared.value }
            : collaborationFailure('COLLABORATION_UNAVAILABLE', 501)
        }
        if (route.path === null) {
          const ctx = { accountId, senderId: event.sender.id, withAuth }
          const local = await runLocal(String(operation), values.data, ctx)
          return operation === 'files.preview' && !isCurrent()
            ? collaborationFailure('ACCOUNT_CHANGED', 409)
            : (local ?? collaborationFailure('COLLABORATION_UNAVAILABLE', 501))
        }
        const result = await withAuth((auth) =>
          isCurrent()
            ? call(auth, route, values.data)
            : Promise.resolve(collaborationFailure('ACCOUNT_CHANGED', 409))
        )
        if (!isCurrent()) {
          return collaborationFailure('ACCOUNT_CHANGED', 409)
        }
        if (result.status === 'off') {
          return collaborationFailure('COLLABORATION_UNAVAILABLE', 501)
        }
        if (result.value.ok && route.method !== 'GET') {
          if (operation === 'shares.revoke') {
            workspaceTransport?.grantChanges.dispatchEvent(new Event('change'))
          }
          broadcast(accountId, collectionNames)
        }
        return result.value
      } catch {
        return collaborationFailure('COLLABORATION_REQUEST_FAILED', 503)
      }
    }
  )

  return {
    accountChanged(): void {
      accountEpoch++
      files.clear()
      void botOutputs
        .clear()
        .then(() => transfers.clearCache())
        .catch(() => undefined)
      broadcast(account(), collectionNames)
    },
    onSync(accountId: string, values: unknown): void {
      if (
        accountId !== account() ||
        !Array.isArray(values) ||
        values.length > collectionNames.length
      ) {
        return
      }
      const collections: CollaborationChange['collections'] = []
      for (const value of values) {
        const parsed = CollaborationCollection.safeParse(value)
        if (parsed.success) {
          collections.push(parsed.data)
        }
      }
      if (collections.length > 0) {
        if (collections.includes('shares') || collections.includes('spaces')) {
          workspaceTransport?.grantChanges.dispatchEvent(new Event('change'))
        }
        broadcast(accountId, collections)
      }
    }
  }
}
