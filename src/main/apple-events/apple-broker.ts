import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  appleReady,
  AppleAuthorizationSchema,
  AppleJobSchema,
  type AppleSource,
  type AppleJob,
  type AppleStatus,
  type AppleAccessRequest,
  type AppleAuthorization,
  type AppleOperationInput
} from '../../shared/bots/apple-events'

export type AppleEntity = 'calendar' | 'reminders'
export type AppleNative = {
  getAuthorizationStatus(entity: AppleEntity): Promise<AppleAuthorization>
  requestFullAccess(entity: AppleEntity): Promise<AppleAuthorization>
  perform(entity: AppleEntity, operation: AppleOperationInput, approved?: unknown): Promise<unknown>
}
export function supportsEventKit(platform: string, release: string): boolean {
  // Darwin 23 ships with macOS 14.
  return platform === 'darwin' && Number.parseInt(release.split('.')[0] ?? '', 10) >= 23
}
export function entityOf(source: AppleSource): AppleEntity {
  return source === 'apple-calendar' ? 'calendar' : 'reminders'
}
export function authorization(value: unknown): AppleAuthorization {
  return AppleAuthorizationSchema.safeParse(value).data ?? 'unsupported'
}

const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
type Dependencies = {
  native: AppleNative
  review: (job: AppleJob, preview: unknown) => Promise<boolean>
  settings: (entity: AppleEntity) => Promise<void>
  receipts: string
}
const refused = () => new Error('Apple access is unavailable. Check Connectors on the Mac.')
export type Validate = () => Promise<void>

/** Desktop session grants stay in this owner window's broker. Revoking also invalidates pending work. */
export class AppleBroker {
  private readonly grants = new Map<string, symbol>()
  private readonly requests = new Map<string, symbol>()
  private readonly pending = new Map<string, { digest: string; result: Promise<unknown> }>()
  constructor(private readonly deps: Dependencies) {}
  private key(job: Pick<AppleJob, 'botId' | 'source'>) {
    return JSON.stringify([job.botId, job.source])
  }
  async status(job: Pick<AppleJob, 'botId' | 'source'>): Promise<AppleStatus> {
    const authorization = await this.deps.native.getAuthorizationStatus(entityOf(job.source))
    return { authorization, granted: this.grants.has(this.key(job)) }
  }
  async access(request: AppleAccessRequest, foreground: () => boolean): Promise<AppleStatus> {
    const key = this.key(request)
    if (request.action === 'status') {
      return this.status(request)
    }
    if (!foreground()) {
      throw refused()
    }
    const entity = entityOf(request.source)
    if (request.action === 'disconnect') {
      this.requests.delete(key)
      this.grants.delete(key)
    } else if (request.action === 'settings') {
      await this.deps.settings(entity)
    } else {
      const token = Symbol()
      this.requests.set(key, token)
      const before = await this.status(request)
      if (!foreground() || this.requests.get(key) !== token) {
        throw refused()
      }
      if (before.authorization === 'notDetermined' || before.authorization === 'writeOnly') {
        await this.deps.native.requestFullAccess(entity)
      }
      const after = await this.status(request)
      if (this.requests.get(key) === token) {
        this.requests.delete(key)
        if (after.authorization === 'fullAccess') {
          this.grants.set(key, token)
        }
      }
    }
    return this.status(request)
  }
  async run(job: AppleJob, validate: Validate): Promise<unknown> {
    const op = AppleJobSchema.parse(job).operation
    const key = this.key(job)
    const grant = this.grants.get(key)
    const check = async () => {
      await validate()
      const status = await this.status(job)
      if (!grant || this.grants.get(key) !== grant || !appleReady(status)) {
        throw refused()
      }
    }
    if (!op) {
      await validate()
      return this.status(job)
    }
    await check()
    const entity = entityOf(job.source)
    if (!('idempotencyKey' in op)) {
      const result = await this.deps.native.perform(entity, op)
      await check()
      return result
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
    check: Validate
  ) {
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
    if (!(await this.deps.review(job, preview))) {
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
