// Files of one Project's consensus: the append-only ledger and the markdown rendered from it.
import { createHash, randomBytes } from 'node:crypto'
import * as fs from 'node:fs'
import { join, relative, resolve } from 'node:path'
import type {
  ConsensusEvent,
  ConsensusEventBody,
  ConsensusEventHead
} from '../../shared/collab/consensus-ledger'

export const CONSENSUS_LEDGER_FILE = 'consensus.jsonl'
export const CONSENSUS_MARKDOWN_FILE = 'CONSENSUS.md'
const WRITABLE_FILES: ReadonlySet<string> = new Set([
  CONSENSUS_LEDGER_FILE,
  CONSENSUS_MARKDOWN_FILE
])

const ID_ALPHABET = '0123456789abcdefghjkmnpqrstvwxyz'

/** `c_` for consensus entries, `s_` for work signals. */
export function generateCollabId(prefix: 'c' | 's'): string {
  return `${prefix}_${Array.from(randomBytes(8), (byte) => ID_ALPHABET[byte % 32]).join('')}`
}

function lineHash(line: string): string {
  return `sha256:${createHash('sha256').update(line, 'utf8').digest('hex')}`
}

function writablePath(dir: string, target: string): string {
  const path = resolve(dir, target)
  if (!WRITABLE_FILES.has(relative(resolve(dir), path))) {
    throw new Error(`Refused to write ${target} in a consensus folder.`)
  }
  return path
}

export function atomicWriteConsensusFile(dir: string, target: string, content: string): void {
  const path = writablePath(dir, target)
  fs.mkdirSync(dir, { recursive: true })
  const temporary = `${path}.tmp.${process.pid}.${randomBytes(4).toString('hex')}`
  try {
    fs.writeFileSync(temporary, content, 'utf8')
    fs.renameSync(temporary, path)
  } catch (error) {
    fs.rmSync(temporary, { force: true })
    throw error
  }
}

function parseEventLine(line: string): ConsensusEvent | null {
  try {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: this module writes every line; the shared header is checked below.
    const event = JSON.parse(line) as ConsensusEvent
    return event?.v === 1 &&
      typeof event.seq === 'number' &&
      typeof event.op === 'string' &&
      typeof event.id === 'string'
      ? event
      : null
  } catch {
    return null
  }
}

export type ConsensusLedgerRead = {
  events: ConsensusEvent[]
  /** Hash of the last readable line, which the next event names as its predecessor. */
  lastLineHash: string | null
  /** Bytes on disk after the read; a different size later means another writer appended. */
  size: number
}

/** Reads the ledger. A last line cut off mid-write is removed so the next append starts clean. */
export function readConsensusLedger(dir: string): ConsensusLedgerRead {
  const path = join(dir, CONSENSUS_LEDGER_FILE)
  let content: string
  try {
    content = fs.readFileSync(path, 'utf8')
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return { events: [], lastLineHash: null, size: 0 }
    }
    throw error
  }
  const lines = content.split('\n').filter((line) => line.trim().length > 0)
  const events: ConsensusEvent[] = []
  let lastValid: string | null = null
  let lastLineValid = true
  for (const line of lines) {
    const event = parseEventLine(line)
    lastLineValid = event !== null
    if (event) {
      events.push(event)
      lastValid = line
    }
  }
  if (!lastLineValid || (content.length > 0 && !content.endsWith('\n'))) {
    const kept = lastLineValid ? lines : lines.slice(0, -1)
    content = kept.map((line) => `${line}\n`).join('')
    atomicWriteConsensusFile(dir, CONSENSUS_LEDGER_FILE, content)
  }
  return {
    events,
    lastLineHash: lastValid === null ? null : lineHash(lastValid),
    size: Buffer.byteLength(content)
  }
}

export function consensusLedgerSize(dir: string): number {
  return fs.statSync(join(dir, CONSENSUS_LEDGER_FILE), { throwIfNoEntry: false })?.size ?? 0
}

export type ConsensusEventDraft = Pick<ConsensusEventHead, 'at' | 'authority' | 'source'> &
  ConsensusEventBody

/** Appends one event, numbered and chained to `ledger`, and returns the ledger as it now stands. */
export function appendConsensusEvent(
  dir: string,
  ledger: ConsensusLedgerRead,
  draft: ConsensusEventDraft
): ConsensusLedgerRead {
  const event: ConsensusEvent = {
    v: 1,
    seq: (ledger.events.at(-1)?.seq ?? 0) + 1,
    ...draft,
    ...(ledger.lastLineHash ? { prev: ledger.lastLineHash } : {})
  }
  const line = JSON.stringify(event)
  const path = writablePath(dir, CONSENSUS_LEDGER_FILE)
  fs.mkdirSync(dir, { recursive: true })
  fs.appendFileSync(path, `${line}\n`, 'utf8')
  return {
    events: [...ledger.events, event],
    lastLineHash: lineHash(line),
    size: ledger.size + Buffer.byteLength(line) + 1
  }
}
