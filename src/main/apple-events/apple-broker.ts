import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  appleReady,
  appleResult,
  unsupportedApple,
  AppleAuthorizationSchema,
  AppleJobSchema,
  type AppleSource,
  type AppleJob,
  type AppleStatus,
  type AppleAccessRequest,
  type AppleAuthorization,
  type AppleOperationInput
} from '../../shared/bots/apple-events'
import type { AppleGrants } from './apple-grant-table'
import type { SelectedFolders } from './selected-folders'

export type AppleEntity = 'calendar' | 'reminders' | 'contacts'
export type AppleNative = {
  getAuthorizationStatus(entity: AppleEntity): Promise<AppleAuthorization>
  requestFullAccess(entity: AppleEntity): Promise<AppleAuthorization>
  perform(entity: AppleEntity, operation: AppleOperationInput, approved?: unknown): Promise<unknown>
}
export function supportsEventKit(platform: string, release: string): boolean {
  // Darwin 23 ships with macOS 14.
  return platform === 'darwin' && Number.parseInt(release.split('.')[0] ?? '', 10) >= 23
}
function entityOf(source: Exclude<AppleSource, 'selected-folders'>): AppleEntity {
  switch (source) {
    case 'apple-calendar':
      return 'calendar'
    case 'apple-reminders':
      return 'reminders'
    case 'apple-contacts':
      return 'contacts'
  }
}
export function authorization(value: unknown): AppleAuthorization {
  return AppleAuthorizationSchema.safeParse(value).data ?? 'unsupported'
}

const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
type Dependencies = {
  native: AppleNative
  review: (job: AppleJob, preview: unknown) => Promise<boolean>
  settings: (entity: AppleEntity) => Promise<void>
  folders?: SelectedFolders
  pickFolder?: () => Promise<string | undefined>
  receipts: string
  /** Where grants are kept across restarts; absent, they end with this broker. */
  grants?: AppleGrants
}
const refused = () => new Error('Apple access is unavailable. Check Connectors on the Mac.')
export type Validate = () => Promise<void>

/**
 * Runs a bot's Apple work under the owner's grant, read again at every step: revoking it anywhere, or
 * granting it anew, invalidates pending work.
 */
export class AppleBroker {
  private readonly grants = new Map<string, { token: symbol; writtenAt: number | null }>()
  private readonly requests = new Map<string, symbol>()
  private readonly pending = new Map<string, { digest: string; result: Promise<unknown> }>()
  constructor(private readonly deps: Dependencies) {}
  private key(job: Pick<AppleJob, 'botId' | 'source'>) {
    return JSON.stringify([job.botId, job.source])
  }
  /** This grant's identity: another one, however alike, is not the grant a job started under. */
  private grantOf(job: Pick<AppleJob, 'botId' | 'source'>): symbol | undefined {
    const key = this.key(job)
    const known = this.grants.get(key)
    if (!this.deps.grants) {
      return known?.token
    }
    const writtenAt = this.deps.grants.granted(job.botId, job.source)
    if (writtenAt === null) {
      this.grants.delete(key)
      return undefined
    }
    if (known?.writtenAt === writtenAt) {
      return known.token
    }
    const token = Symbol()
    this.grants.set(key, { token, writtenAt })
    return token
  }
  private grant(job: Pick<AppleJob, 'botId' | 'source'>, token: symbol): void {
    this.deps.grants?.grant(job.botId, job.source)
    const writtenAt = this.deps.grants?.granted(job.botId, job.source) ?? null
    this.grants.set(this.key(job), { token, writtenAt })
  }
  private revoke(job: Pick<AppleJob, 'botId' | 'source'>): void {
    this.grants.delete(this.key(job))
    this.deps.grants?.revoke(job.botId, job.source)
  }
  async status(job: Pick<AppleJob, 'botId' | 'source'>): Promise<AppleStatus> {
    const { native, folders } = this.deps
    if (job.source === 'selected-folders') {
      if (!folders) {
        return unsupportedApple
      }
      const selected = await folders.status(job.botId)
      return {
        authorization: selected.some((folder) => folder.available) ? 'fullAccess' : 'notDetermined',
        granted: this.grantOf(job) !== undefined,
        folders: selected
      }
    }
    const authorization = await native.getAuthorizationStatus(entityOf(job.source))
    return { authorization, granted: this.grantOf(job) !== undefined }
  }
  async access(
    request: AppleAccessRequest,
    foreground: () => boolean,
    current: () => boolean = () => true
  ): Promise<AppleStatus> {
    if (request.action === 'status') {
      return this.status(request)
    }
    if (!foreground()) {
      throw refused()
    }
    const key = this.key(request)
    if (request.action === 'disconnect') {
      this.requests.delete(key)
      this.revoke(request)
    } else if (request.source === 'selected-folders') {
      await this.accessFolders(request, foreground, current)
    } else if (request.action === 'settings') {
      await this.deps.settings(entityOf(request.source))
    } else {
      const entity = entityOf(request.source)
      const token = Symbol()
      this.requests.set(key, token)
      try {
        const before = await this.status(request)
        if (!foreground() || this.requests.get(key) !== token) {
          throw refused()
        }
        if (before.authorization === 'notDetermined' || before.authorization === 'writeOnly') {
          await this.deps.native.requestFullAccess(entity)
        }
        const after = await this.status(request)
        if (current() && this.requests.get(key) === token && after.authorization === 'fullAccess') {
          this.grant(request, token)
        }
      } finally {
        if (this.requests.get(key) === token) {
          this.requests.delete(key)
        }
      }
    }
    return this.status(request)
  }

  private async accessFolders(
    request: AppleAccessRequest,
    foreground: () => boolean,
    current: () => boolean
  ) {
    const { folders, pickFolder } = this.deps
    if (!folders || !pickFolder) {
      throw refused()
    }
    const key = this.key(request)
    if (request.action === 'removeFolder') {
      this.requests.delete(key)
      if (!folders.remove(request.botId, request.folderId)) {
        this.revoke(request)
      }
      return
    }
    if (request.action !== 'connect' && request.action !== 'addFolder') {
      throw refused()
    }
    const token = Symbol()
    this.requests.set(key, token)
    const pending = () => current() && this.requests.get(key) === token
    try {
      const before = await this.status(request)
      if (request.action === 'addFolder' || before.authorization !== 'fullAccess') {
        if (!foreground() || !pending()) {
          throw refused()
        }
        const selected = await pickFolder()
        if (selected && pending()) {
          await folders.add(request.botId, selected, pending)
        }
      }
      const after = await this.status(request)
      if (request.action === 'connect' && pending() && after.authorization === 'fullAccess') {
        this.grant(request, token)
      }
    } finally {
      if (this.requests.get(key) === token) {
        this.requests.delete(key)
      }
    }
  }

  async run(job: AppleJob, validate: Validate): Promise<unknown> {
    const op = AppleJobSchema.parse(job).operation
    const key = this.key(job)
    const grant = this.grantOf(job)
    const check = async () => {
      await validate()
      const status = await this.status(job)
      if (
        !grant ||
        this.grantOf(job) !== grant ||
        !appleReady(status) ||
        (op &&
          'folderId' in op &&
          !status.folders?.some((folder) => folder.id === op.folderId && folder.available))
      ) {
        throw refused()
      }
      return status
    }
    if (!op) {
      await validate()
      return this.status(job)
    }
    const initialStatus = await check()
    if (job.source === 'selected-folders') {
      if (!this.deps.folders || (op.action !== 'listFolders' && !('folderId' in op))) {
        throw refused()
      }
      if (op.action === 'listFolders') {
        return (
          initialStatus.folders?.flatMap(({ available, ...folder }) =>
            available ? [folder] : []
          ) ?? []
        )
      }
      const result = await this.deps.folders.run(job.botId, op)
      await check()
      return appleResult(op, result)
    }
    const entity = entityOf(job.source)
    if (!('idempotencyKey' in op)) {
      const result = await this.deps.native.perform(entity, op)
      await check()
      return op.action === 'searchContacts' ? appleResult(op, result) : result
    }
    const name = hash([key, op.idempotencyKey])
    const digest = hash(op)
    const existing = this.pending.get(name)
    if (existing) {
      if (existing.digest !== digest) {
        throw new Error('This key belongs to another change.')
      }
      return existing.result
    }
    const result = this.write(job, op, name, digest, check)
    this.pending.set(name, { digest, result })
    try {
      return await result
    } finally {
      this.pending.delete(name)
    }
  }
  private async write(
    job: AppleJob,
    op: AppleOperationInput,
    name: string,
    digest: string,
    check: () => Promise<unknown>
  ) {
    if (job.source !== 'apple-calendar' && job.source !== 'apple-reminders') {
      throw refused()
    }
    const entity = entityOf(job.source)
    const folder = this.deps.receipts
    await mkdir(folder, { recursive: true, mode: 0o700 })
    const file = join(folder, name)
    const prior = await readFile(file, 'utf8').catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') {
        throw refused()
      }
      return null
    })
    if (prior !== null) {
      await check()
      if (prior === digest) {
        return { alreadyApplied: true }
      }
      throw new Error(
        'This change is pending or the key has been used. Check the item before retrying.'
      )
    }
    await check()
    const preview = await this.deps.native.perform(entity, op)
    await check()
    if (!job.ownerApproved && !(await this.deps.review(job, preview))) {
      throw new Error('The change was canceled.')
    }
    await check()
    // Claim before committing. A crash leaves an uncertain claim, never permission to duplicate a write.
    await writeFile(file, 'pending', { flag: 'wx', mode: 0o600 })
    await check()
    const result = await this.deps.native.perform(entity, op, preview)
    await writeFile(file, digest, { mode: 0o600 })
    await check()
    return result
  }
}
