import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
// Desktop host for shared-chat bot outputs: bots propose through the runtime, the signed-in owner approves
// from the trusted window only, and approval publishes the staged copy with bot attribution.
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import * as z from 'zod'
import {
  collaborationRoute,
  type CollaborationResult,
  SpaceFileWire,
  SpaceSummaryWire,
  UploadWire
} from '../../shared/conversations/collaboration-wire'
import { collaborationFailure } from '../people/collaboration-cloud-client'
import { CollaborationBotOutputs } from '../people/collaboration-bot-outputs'
import { installBotOutputProposer } from '../people/collaboration-bot-output-slot'
import type { CollaborationTransfers } from '../people/collaboration-file-transfers'
import type { WithSyncAuth } from '../people/people-account-ops'
import type { SyncAuth } from '../people/people-sync-client'

type CloudCall = (
  auth: SyncAuth,
  route: NonNullable<ReturnType<typeof collaborationRoute>>,
  values: Record<string, unknown>
) => Promise<CollaborationResult<unknown>>

type Ctx = { accountId: string; senderId: number; withAuth: WithSyncAuth }

const FileList = lazyZodSchema(() => z.object({ items: z.array(SpaceFileWire) }))

export function createBotOutputHost(deps: {
  call: CloudCall
  withAuth: WithSyncAuth
  account: () => string | null
  transfers: CollaborationTransfers
  stagingRoot: () => string
  broadcast: (accountId: string) => void
}) {
  const outputs = new CollaborationBotOutputs(deps.stagingRoot, deps.broadcast)

  async function cloud<T>(
    operation: string,
    values: Record<string, unknown>,
    schema: z.ZodType<T>
  ) {
    const route = collaborationRoute(operation)
    if (!route) {
      return collaborationFailure('INVALID_REQUEST', 400)
    }
    const result = await deps.withAuth((auth) => deps.call(auth, route, values))
    if (result.status !== 'ok') {
      return collaborationFailure('COLLABORATION_UNAVAILABLE', 501)
    }
    if (!result.value.ok) {
      return result.value
    }
    const parsed = schema.safeParse(result.value.value)
    return parsed.success
      ? { ok: true as const, value: parsed.data }
      : collaborationFailure('INVALID_RESPONSE', 502)
  }

  /** A chat has no row for its files until something is first shared, so a missing one is made here. */
  async function spaceSummary(conversationId: string, kind: 'group' | 'direct') {
    const found = await cloud('spaces.get', { spaceId: conversationId }, SpaceSummaryWire)
    return found.ok || found.error.code !== 'NOT_FOUND'
      ? found
      : cloud(
          kind === 'direct' ? 'spaces.ensureDirect' : 'spaces.ensureGroup',
          { conversationId, operationId: randomUUID() },
          SpaceSummaryWire
        )
  }

  async function publishAsBot(
    ctx: Ctx,
    proposal: Parameters<Parameters<CollaborationBotOutputs['approve']>[2]>[0]
  ): Promise<{ ok: true; revision: number } | { ok: false; code: string }> {
    const onBehalfOf = { kind: 'bot', botId: proposal.botId }
    const files = await cloud('files.list', { spaceId: proposal.spaceId, limit: 100 }, FileList)
    if (!files.ok) {
      return { ok: false, code: files.error.code }
    }
    // A same-named file continues as its next version; anything else starts a new file.
    const existing = files.value.items.find((file) => file.name === proposal.name)
    const base = existing
      ? { fileId: existing.fileId, baseRevisionId: existing.latestRevision.revisionId }
      : {}
    const upload = await cloud(
      'files.start',
      {
        spaceId: proposal.spaceId,
        operationId: randomUUID(),
        ...base,
        ...(existing ? {} : { name: proposal.name }),
        mediaType: proposal.mediaType,
        sizeBytes: proposal.sizeBytes,
        sha256: proposal.sha256,
        onBehalfOf
      },
      UploadWire
    )
    if (!upload.ok) {
      return { ok: false, code: upload.error.code }
    }
    const sent = await deps.transfers.uploadPath(ctx, {
      spaceId: proposal.spaceId,
      uploadId: upload.value.uploadId,
      filePath: proposal.filePath,
      sha256: proposal.sha256
    })
    if (!sent.ok) {
      return { ok: false, code: sent.error.code }
    }
    const committed = await cloud(
      'files.commit',
      {
        spaceId: proposal.spaceId,
        uploadId: upload.value.uploadId,
        operationId: randomUUID(),
        ...(existing ? { baseRevisionId: existing.latestRevision.revisionId } : {}),
        onBehalfOf
      },
      SpaceFileWire
    )
    return committed.ok
      ? { ok: true, revision: committed.value.latestRevision.number }
      : { ok: false, code: committed.error.code }
  }

  installBotOutputProposer({
    propose: async ({ directWith, ...input }) => {
      const accountId = deps.account()
      if (!accountId) {
        throw new Error('Sign in to Knotport on this computer before posting to a chat.')
      }
      const kind = directWith === undefined ? 'group' : 'direct'
      const space = await spaceSummary(input.spaceId, kind)
      if (!space.ok || space.value.kind !== kind || space.value.archivedAt) {
        throw new Error(
          kind === 'direct'
            ? 'Files cannot be shared in that chat right now.'
            : 'That conversation is not an open group.'
        )
      }
      if (!space.value.permissions.publish) {
        throw new Error(
          `The bot owner cannot publish files in that ${kind === 'direct' ? 'chat' : 'group'}.`
        )
      }
      return outputs.propose({ ...input, accountId, spaceTitle: directWith ?? space.value.title })
    },
    status: (proposalId) => {
      const accountId = deps.account()
      return accountId ? outputs.status(accountId, proposalId) : null
    }
  })

  return {
    async run(
      operation: string,
      input: Record<string, unknown>,
      ctx: Ctx
    ): Promise<CollaborationResult<unknown> | null> {
      const proposalId = String(input.proposalId ?? '')
      switch (operation) {
        case 'botOutputs.list': {
          const spaceId = typeof input.spaceId === 'string' ? input.spaceId : undefined
          return { ok: true, value: { items: outputs.list(ctx.accountId, spaceId) } }
        }
        case 'botOutputs.approve': {
          const result = await outputs.approve(ctx.accountId, proposalId, (proposal) =>
            publishAsBot(ctx, proposal)
          )
          return result ? { ok: true, value: result } : collaborationFailure('NOT_FOUND', 404)
        }
        case 'botOutputs.decline': {
          const result = await outputs.decline(ctx.accountId, proposalId)
          return result ? { ok: true, value: result } : collaborationFailure('NOT_FOUND', 404)
        }
        case 'botOutputs.review': {
          const staged = outputs.stagedFile(ctx.accountId, proposalId)
          return staged
            ? deps.transfers.openLocal(ctx, { ...staged, key: `review-${proposalId}` })
            : collaborationFailure('NOT_FOUND', 404)
        }
        default:
          return null
      }
    },
    async clear(): Promise<void> {
      await outputs.clear()
    },
    dispose(): void {
      installBotOutputProposer(null)
    }
  }
}

export function botOutputStagingRoot(cacheRoot: string): string {
  return path.join(cacheRoot, 'bot-outputs')
}
