import { createHash } from 'node:crypto'
import { appendFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  appendConsensusEvent,
  atomicWriteConsensusFile,
  CONSENSUS_LEDGER_FILE,
  CONSENSUS_MARKDOWN_FILE,
  readConsensusLedger,
  type ConsensusEventDraft
} from './consensus-ledger-io'

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'collab-ledger-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const cite = (id: string): ConsensusEventDraft => ({
  at: '2026-12-01T00:00:00.000Z',
  authority: 'bot',
  source: null,
  op: 'cite',
  id
})
const append = (id: string) => appendConsensusEvent(dir, readConsensusLedger(dir), cite(id))
const ledgerPath = () => join(dir, CONSENSUS_LEDGER_FILE)

describe('consensus ledger files', () => {
  it('reads back what was appended, numbered in order', () => {
    append('c_1')
    const written = append('c_2')
    const read = readConsensusLedger(dir)
    expect(read).toEqual(written)
    expect(read.events.map((event) => [event.seq, event.id])).toEqual([
      [1, 'c_1'],
      [2, 'c_2']
    ])
  })

  it('chains each line to the hash of the one before it', () => {
    append('c_1')
    append('c_2')
    const [first = '', second = ''] = readFileSync(ledgerPath(), 'utf8').split('\n')
    expect(JSON.parse(first)).not.toHaveProperty('prev')
    expect(JSON.parse(second).prev).toBe(
      `sha256:${createHash('sha256').update(first, 'utf8').digest('hex')}`
    )
  })

  it('removes a last line cut off mid-write and keeps appending after it', () => {
    append('c_1')
    appendFileSync(ledgerPath(), '{"v":1,"seq":2,"op":"ci')
    expect(readConsensusLedger(dir).events).toHaveLength(1)
    append('c_2')
    expect(readConsensusLedger(dir).events.map((event) => event.seq)).toEqual([1, 2])
  })

  it('writes only its two files', () => {
    atomicWriteConsensusFile(dir, CONSENSUS_MARKDOWN_FILE, '# Consensus\n')
    expect(() => atomicWriteConsensusFile(dir, 'notes.md', 'x')).toThrow(/Refused to write/)
    expect(() => atomicWriteConsensusFile(dir, '../CONSENSUS.md', 'x')).toThrow(/Refused to write/)
  })
})
