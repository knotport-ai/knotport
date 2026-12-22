import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CONSENSUS_MARKDOWN_FILE } from './consensus-ledger-io'
import { ConsensusStore, type ConsensusActor } from './consensus-store'

const OWNER: ConsensusActor = { authority: 'owner', source: null }
const AGENT: ConsensusActor = { authority: 'bot', source: 'pane-1' }

let dir: string
let now: number
let store: ConsensusStore
const onChanged = vi.fn()
const openStore = () =>
  new ConsensusStore({
    folderOf: (projectId) => join(dir, projectId),
    rootsOf: () => ({ homeDir: '/home/sam', repoRoots: ['/home/sam/app'] }),
    now: () => now,
    onChanged
  })

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'collab-store-'))
  now = Date.parse('2026-12-01T10:00:00.000Z')
  onChanged.mockClear()
  store = openStore()
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('ConsensusStore', () => {
  it('keeps proposals, decisions and the rendered file across a reopen', () => {
    const entry = store.propose('p1', { claim: 'Relay first', why: 'It survives NAT' }, AGENT)
    expect(entry.state).toBe('proposed')
    store.ratify('p1', '#1', OWNER, entry.version)
    expect(openStore().require('p1', '1')).toMatchObject({ state: 'active', id: entry.id })
    expect(readFileSync(join(dir, 'p1', CONSENSUS_MARKDOWN_FILE), 'utf8')).toContain(
      '- #1 Relay first (2026-12-01) Why: It survives NAT'
    )
    expect(onChanged).toHaveBeenCalledTimes(2)
    expect(store.read('p2').entries).toEqual([])
  })

  it('refuses a write decided on an older version', () => {
    const entry = store.propose('p1', { claim: 'One', weight: 'firm' }, OWNER)
    store.downgrade('p1', entry.id, OWNER, entry.version)
    expect(() => store.withdraw('p1', entry.id, OWNER, entry.version)).toThrow(
      expect.objectContaining({ code: 'version_conflict' })
    )
  })

  it('lets only the owner decide', () => {
    const entry = store.propose('p1', { claim: 'One' }, AGENT)
    expect(() => store.ratify('p1', entry.id, AGENT)).toThrow('Only the owner can decide this.')
    expect(store.require('p1', entry.id).state).toBe('proposed')
  })

  it('removes secrets and machine paths before anything is written', () => {
    const token = `ghp_${'a'.repeat(30)}`
    const entry = store.propose(
      'p1',
      { claim: `Read /home/sam/app/src/a.ts with ${token}`, rejected: ['/home/sam/old'] },
      AGENT
    )
    expect(entry.claim).toBe('Read src/a.ts with [redacted-secret]')
    expect(entry.rejected).toEqual(['~/old'])
  })

  it('writes at most one citation a day for an entry', () => {
    const entry = store.propose('p1', { claim: 'One' }, OWNER)
    store.cite('p1', entry.id, AGENT)
    now += 60_000
    store.cite('p1', entry.id, AGENT)
    expect(store.read('p1').lastSeq).toBe(2)
    now += 24 * 60 * 60_000
    store.cite('p1', entry.id, AGENT)
    expect(store.read('p1').lastSeq).toBe(3)
  })

  it('sees lines another process appended', () => {
    store.propose('p1', { claim: 'One' }, OWNER)
    openStore().propose('p1', { claim: 'Two' }, OWNER)
    expect(store.read('p1').entries.map((entry) => entry.claim)).toEqual(['One', 'Two'])
  })

  it('names a missing entry', () => {
    expect(() => store.require('p1', '#4')).toThrow('This Project has no consensus #4.')
  })
})
