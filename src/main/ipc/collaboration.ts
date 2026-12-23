import path from 'node:path'
import { BrowserWindow, dialog, ipcMain, shell, webContents } from 'electron'
import {
  COLLABORATION_CHANGED_CHANNEL,
  COLLABORATION_REQUEST_CHANNEL,
  CollaborationCollection,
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
import type { CollaborationWorkspaceTransport } from '../people/collaboration-workspace-transport'
import { runScopedWorkspaceRequest } from '../people/collaboration-workspace-request'
import { isTrustedUIRenderer, isTrustedUIRendererMainFrame } from './ui'
import type { LocalBotGenerationDeps } from '../text-generation/local-bot-generation'
import { registerDocumentIpc } from './collaboration-documents'
import { copyRevisionToClipboard } from './collaboration-revision-copy'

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
  workspaceTransport?: CollaborationWorkspaceTransport,
  generationDeps: LocalBotGenerationDeps = { getSettings: () => null }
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
  const documents = registerDocumentIpc(account, () => accountEpoch, withAuth, call, generationDeps)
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
    async (event, operation: unknown, input: unknown, expectedAccount: unknown) => {
      if (!isTrustedUIRendererMainFrame(event)) {
        return collaborationFailure('FORBIDDEN', 403)
      }
      const route = collaborationRoute(operation)
      const values = route?.input.safeParse(input)
      if (!route || !values?.success) {
        return collaborationFailure('INVALID_REQUEST', 400)
      }
      const accountId = account()
      if (expectedAccount !== undefined && expectedAccount !== accountId) {
        return collaborationFailure('ACCOUNT_CHANGED', 409)
      }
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
          return await runScopedWorkspaceRequest(
            { shareId: values.data.shareId, request: values.data.request },
            {
              accountId,
              call,
              isCurrent,
              transport: workspaceTransport,
              withAuth
            }
          )
        }
        const staged = files.handleStageOperation(
          operation,
          values.data,
          event.sender,
          accountId,
          isCurrent
        )
        if (staged) {
          return await staged
        }
        if (operation === 'files.upload') {
          const { spaceId, uploadId, selectionHandle } = values.data as {
            spaceId: string
            uploadId: string
            selectionHandle: string
          }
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
          if (operation === 'files.copy') {
            return await copyRevisionToClipboard(values.data, ctx, {
              transfers,
              cacheRoot: cacheRoot(),
              isCurrent
            })
          }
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
        if (
          result.value.ok &&
          route.method !== 'GET' &&
          operation !== 'documents.push' &&
          operation !== 'documents.publishPresence'
        ) {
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
      documents.accountChanged()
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
        if (
          collections.includes('spaces') ||
          (collections.includes('documents') && collections.includes('activity'))
        ) {
          void documents.revalidate(accountId).catch(() => undefined)
        }
        if (collections.includes('spaces') && collections.includes('files')) {
          void transfers.clearAccountCache(accountId).catch(() => undefined)
        }
        broadcast(accountId, collections)
      }
    }
  }
}
