import type {
  JournalForkPreparationInput,
  JournalForkPreparationResult
} from './journal-fork-preparation'
import type { JournalDomainImportHeader, JournalDomainImportPage } from './journal-domain-import'
import { describeJournalReaderOperation } from './journal-sql-reader-requests'
import type {
  JournalSqlReaderOperation,
  JournalSqlReaderResult
} from './journal-sql-reader-protocol'
import type { ReaderSlot } from './journal-sql-reader-slot'

type SlotSender = (operation: JournalSqlReaderOperation) => {
  id: number
  result: Promise<JournalSqlReaderResult>
}

export async function prepareJournalSqlForkReader(
  slot: ReaderSlot,
  send: SlotSender,
  input: JournalForkPreparationInput,
  release: () => void
): Promise<JournalSqlForkReader> {
  const operation = { kind: 'fork-prepare', input } as const
  const request = send(operation)
  const result = await request.result
  if (result.type !== 'fork-prepared') {
    throw new Error('fork reader returned no preparation')
  }
  const { chat } = describeJournalReaderOperation(operation)
  return new JournalSqlForkReader(slot, request.id, release, chat)
}

export async function prepareJournalSqlConversionReader(
  slot: ReaderSlot,
  send: SlotSender,
  sessionId: string,
  release: () => void
): Promise<JournalSqlConversionReader | null> {
  const operation = { kind: 'conversion-prepare', sessionId } as const
  const request = send(operation)
  try {
    const response = await request.result
    if (response.type !== 'prepared') {
      throw new Error('journal reader returned no prepared conversion')
    }
    if (!response.conversion) {
      release()
      return null
    }
    const { chat } = describeJournalReaderOperation(operation)
    return new JournalSqlConversionReader(response.conversion, slot, request.id, release, chat)
  } catch (error) {
    release()
    throw error
  }
}

export class JournalSqlForkReader {
  private closing?: Promise<void>
  constructor(
    private readonly slot: ReaderSlot,
    private readonly preparationId: number,
    private readonly release: () => void,
    private readonly chat: string | null
  ) {}
  async next(): Promise<JournalForkPreparationResult> {
    const response = await this.slot.request(
      { kind: 'fork-next', preparationId: this.preparationId },
      { chat: this.chat }
    )
    if (response.type !== 'fork-next') {
      throw new Error('fork reader returned no preparation step')
    }
    return response.result
  }
  close(): Promise<void> {
    return (this.closing ??= this.slot
      .request({ kind: 'fork-release', preparationId: this.preparationId }, { chat: this.chat })
      .then(() => {})
      .finally(this.release))
  }
}

/** The reservation keeps pages on the worker holding this chat's restored rows. */
export class JournalSqlConversionReader {
  private closing?: Promise<void>

  constructor(
    readonly header: JournalDomainImportHeader,
    private readonly slot: ReaderSlot,
    private readonly conversionId: number,
    private readonly release: () => void,
    private readonly chat: string | null
  ) {}

  async next(): Promise<JournalDomainImportPage | null> {
    const response = await this.slot.request(
      { kind: 'conversion-page', conversionId: this.conversionId },
      { chat: this.chat }
    )
    if (response.type !== 'rows') {
      throw new Error('journal reader returned no conversion page')
    }
    return response.page
  }

  close(): Promise<void> {
    return (this.closing ??= this.slot
      .request({ kind: 'conversion-release', conversionId: this.conversionId }, { chat: this.chat })
      .then(() => {})
      .finally(this.release))
  }
}
