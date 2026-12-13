import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { z } from 'zod'
import { BotIdSchema, type BotId } from '../../../shared/conversations/chat-view'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import type { OwnerCommandSigner } from '../../security/owner-command-signer'
import { writeAtomicPrivateFileAsync } from '../../security/owner-command-signer-storage'

const admissionFile = lazyZodSchema(() => z.array(z.unknown()))
const admissionRecord = lazyZodSchema(() =>
  z.object({
    botId: BotIdSchema,
    enrollmentId: z.uuidv4(),
    signature: z.string().regex(/^[A-Za-z0-9_-]{86}$/),
    existing: z.literal(true).optional(),
    state: z.enum(['local', 'pending', 'pending_existing', 'enrolled', 'retiring', 'retired'])
  })
)

export type PreviewBotAdmission = z.infer<typeof admissionRecord>

type AdmissionSigner = Pick<OwnerCommandSigner, 'ensurePersisted' | 'previewBotAdmissionSigner'>

function admissionProof(
  record: Pick<PreviewBotAdmission, 'existing' | 'state'>
): 'existing' | 'local' | undefined {
  return record.existing ? 'existing' : record.state === 'local' ? 'local' : undefined
}

export class PreviewBotAdmissions {
  private records = new Map<BotId, PreviewBotAdmission>()
  private loaded?: Promise<void>
  private writes = Promise.resolve()

  constructor(
    private readonly file: string,
    private readonly signer: () => AdmissionSigner
  ) {}

  load(): Promise<void> {
    this.loaded ??= this.read()
    return this.loaded
  }

  private async read(): Promise<void> {
    const json = await readFile(this.file, 'utf8').catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') {
        throw error
      }
      return null
    })
    if (json === null) {
      return
    }
    const records = admissionFile.parse(JSON.parse(json))
    const signer = this.signer()
    await signer.ensurePersisted()
    const admission = signer.previewBotAdmissionSigner()
    for (const entry of records) {
      const result = admissionRecord.safeParse(entry)
      if (result.success) {
        const record = result.data
        if (
          admission.verify(
            record.botId,
            record.enrollmentId,
            record.signature,
            admissionProof(record)
          )
        ) {
          this.records.set(record.botId, record)
        }
      }
    }
  }

  list = (): PreviewBotAdmission[] => [...this.records.values()]

  async record(botId: BotId, state: 'local' | 'pending' | 'pending_existing'): Promise<void> {
    const signer = this.signer()
    await signer.ensurePersisted()
    const enrollmentId = randomUUID()
    await this.write((records) => {
      const prior = records.get(botId)
      if (prior && !(state === 'pending_existing' && prior.state === 'local')) {
        return false
      }
      const existing = state === 'pending_existing' ? true : undefined
      records.set(botId, {
        botId,
        enrollmentId,
        signature: signer
          .previewBotAdmissionSigner()
          .sign(botId, enrollmentId, admissionProof({ existing, state })),
        ...(existing ? { existing } : {}),
        state
      })
      return true
    })
  }

  async admit(botId: BotId): Promise<void> {
    const signer = this.signer()
    await signer.ensurePersisted()
    return this.write((records) => {
      const record = records.get(botId)
      if (record?.state === 'pending' || record?.state === 'enrolled') {
        return false
      }
      if (record?.state !== 'local') {
        throw new Error('Preview has no local creation proof for this bot')
      }
      const signature = signer.previewBotAdmissionSigner().sign(botId, record.enrollmentId)
      records.set(botId, { ...record, signature, state: 'pending' })
      return true
    })
  }

  retire(botId: BotId, canonicalDeletion = false): Promise<void> {
    return this.write((records) => {
      const record = records.get(botId)
      if (record?.existing && !canonicalDeletion) {
        throw new Error('Use the original Bot installation to manage this bot’s canonical route')
      }
      if (
        !record ||
        record.state === 'local' ||
        record.state === 'retiring' ||
        record.state === 'retired'
      ) {
        return false
      }
      records.set(botId, { ...record, state: 'retiring' })
      return true
    })
  }

  settle(expected: PreviewBotAdmission, next: 'enrolled' | 'retired'): Promise<void> {
    return this.write((records) => {
      if (records.get(expected.botId) !== expected) {
        return false
      }
      records.set(expected.botId, { ...expected, state: next })
      return true
    })
  }

  private write(update: (records: Map<BotId, PreviewBotAdmission>) => boolean): Promise<void> {
    const work = this.writes.then(async () => {
      await this.load()
      const records = new Map(this.records)
      if (!update(records)) {
        return
      }
      await writeAtomicPrivateFileAsync(this.file, JSON.stringify([...records.values()]))
      this.records = records
    })
    this.writes = work.catch(() => undefined)
    return work
  }
}
