import { createHash, randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { AccountId } from '../../shared/conversations/people'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import { writeSecureFileAsync } from '../../shared/secure-storage/secure-file-async-write'
import { isENOENT } from '../filesystem/local-file-io/filesystem-path-containment'
import { folderIdentity } from '../bots/team-share/bot-share-folder'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
import type { BotHostRegistration } from '../bots/shared-groups/bot-host-registration'
import type { SyncAuth } from './people-sync-client'
import { z } from 'zod'

const storedTarget = lazyZodSchema(() =>
  z.object({
    targetId: z.uuid(),
    workspaceId: z.string(),
    instance: z.string().optional(),
    identity: z.string(),
    accountId: z.string()
  })
)

export class CollaborationWorkspaceTargets {
  private pending = new Map<string, Promise<string>>()

  constructor(
    private readonly directory: () => string,
    private readonly runtime: () => Pick<KnotportRuntimeService, 'resolveRuntimeFileTarget'> | null,
    private readonly host: Pick<BotHostRegistration, 'registerCollaborationWorkspace'>
  ) {}

  async prepare(
    auth: SyncAuth,
    accountId: AccountId,
    workspaceId: string,
    isCurrent: () => boolean
  ): Promise<{ targetId: string }> {
    const runtime = this.runtime()
    const target = await runtime?.resolveRuntimeFileTarget(`id:${workspaceId}`)
    if (
      target?.executionHostId !== 'local' ||
      target.worktree.id !== workspaceId ||
      target.worktree.isArchived
    ) {
      throw new Error('This installation does not own the selected workspace')
    }
    const identity = await folderIdentity(target.worktree.path)
    if (identity === null || !isCurrent()) {
      throw new Error('The workspace or account changed')
    }
    const directory = this.directory()
    const targetId = await this.idFor(
      directory,
      accountId,
      workspaceId,
      target.worktree.instanceId,
      identity,
      isCurrent
    )
    const title = target.worktree.displayName
      .split(/[\\/]/)
      .at(-1)
      ?.replace(/\p{Cc}/gu, '')
      .trim()
    const label = Array.from(title || 'Workspace')
      .slice(0, 80)
      .join('')
    await this.host.registerCollaborationWorkspace(auth, accountId, { targetId, label }, isCurrent)
    return { targetId }
  }

  async resolve(targetId: string, accountId: AccountId) {
    const parsed = z.uuid().parse(targetId)
    const raw = await readFile(
      join(this.directory(), 'collaboration-workspaces', `${parsed}.target`),
      'utf8'
    )
    const record = storedTarget.parse(JSON.parse(raw))
    const runtime = this.runtime()
    if (!runtime || record.accountId !== accountId || record.targetId !== targetId) {
      return null
    }
    const selector = `id:${record.workspaceId}`
    const target = await runtime.resolveRuntimeFileTarget(selector)
    if (
      target.executionHostId !== 'local' ||
      target.worktree.id !== record.workspaceId ||
      target.worktree.isArchived ||
      target.worktree.instanceId !== record.instance ||
      (await folderIdentity(target.worktree.path)) !== record.identity
    ) {
      return null
    }
    return { selector, path: target.worktree.path, identity: record.identity }
  }

  private async idFor(
    directory: string,
    accountId: AccountId,
    workspaceId: string,
    instance: string | undefined,
    identity: string,
    isCurrent: () => boolean
  ): Promise<string> {
    const key = createHash('sha256')
      .update(JSON.stringify([accountId, workspaceId, instance, identity]))
      .digest('hex')
    const path = join(directory, 'collaboration-workspaces', key)
    const existing = this.pending.get(path)
    if (existing) {
      return await existing
    }
    const saved = (async () => {
      const current = await readFile(path, 'utf8').catch((error: unknown) => {
        if (!isENOENT(error)) {
          throw error
        }
        return null
      })
      if (current !== null) {
        const record = JSON.parse(current)
        if (typeof record?.targetId !== 'string') {
          throw new Error('The workspace registration is unreadable')
        }
        return record.targetId
      }
      const targetId = randomUUID()
      const record = JSON.stringify({ targetId, workspaceId, instance, identity, accountId })
      const registered = await writeSecureFileAsync(
        join(directory, 'collaboration-workspaces', `${targetId}.target`),
        record,
        { durable: true, shouldPublish: isCurrent }
      )
      if (!registered) {
        throw new Error('The account changed')
      }
      const written = await writeSecureFileAsync(path, JSON.stringify({ targetId }), {
        durable: true,
        shouldPublish: isCurrent
      })
      if (!written) {
        throw new Error('The account changed')
      }
      return targetId
    })()
    this.pending.set(path, saved)
    try {
      return await saved
    } finally {
      this.pending.delete(path)
    }
  }
}
