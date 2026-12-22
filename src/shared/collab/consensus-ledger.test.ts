import { describe, expect, it } from 'vitest'
import {
  CONSENSUS_DORMANT_DAYS,
  findConsensusEntry,
  foldConsensus,
  type ConsensusChallenge,
  type ConsensusEvent,
  type ConsensusEventBody
} from './consensus-ledger'
import { consensusIndexLines, renderConsensusMarkdown } from './consensus-render'

const START = Date.parse('2026-12-01T00:00:00.000Z')
const HOUR = 60 * 60_000

type Draft = { body: ConsensusEventBody; by?: 'owner' | 'bot'; atMs?: number }

function events(...drafts: Draft[]): ConsensusEvent[] {
  return drafts.map(({ body, by = 'bot', atMs }, index) => ({
    v: 1,
    seq: index + 1,
    at: new Date(atMs ?? START + index * HOUR).toISOString(),
    authority: by,
    source: null,
    ...body
  }))
}

const propose = (id: string, claim: string, supersedes: string | null = null): Draft => ({
  body: { op: 'propose', id, claim, why: null, rejected: [], weight: 'firm', supersedes }
})
const ratify = (id: string): Draft => ({ body: { op: 'ratify', id }, by: 'owner' })

const challenge: ConsensusChallenge = {
  question: 'How long is a host id?',
  why: 'Both cannot hold.',
  boundary: 'host id validation',
  proposal: null,
  parties: [
    party('s_a', 'Claude 1', 'It is 22 characters'),
    party('s_b', 'Claude 2', 'It is 16 characters')
  ],
  refs: ['src/host-id.ts'],
  pairKey: 's_a|s_b',
  fingerprint: 'f1'
}

function party(id: string, label: string, stance: string): ConsensusChallenge['parties'][0] {
  return { kind: 'signal', id, label, stance, paneKey: id, address: null, taskId: null }
}

const challenged = (id: string, extra: { bookkeeping?: true } = {}): Draft => ({
  body: { op: 'challenge', id, challenge, needsYou: null, gates: [], ...extra }
})

describe('foldConsensus', () => {
  it('keeps an agent proposal proposed until the owner ratifies it', () => {
    const proposed = foldConsensus(events(propose('c_1', 'Relay  first')))
    expect(proposed.entries[0]).toMatchObject({
      number: 1,
      state: 'proposed',
      claim: 'Relay first',
      spaceId: null,
      version: 1
    })
    const active = foldConsensus(events(propose('c_1', 'Relay first'), ratify('c_1')))
    expect(active.entries[0]).toMatchObject({ state: 'active', authority: 'owner', version: 2 })
  })

  it('ignores deciding events that do not carry the owner authority', () => {
    const folded = foldConsensus(
      events(
        propose('c_1', 'Relay first'),
        { body: { op: 'ratify', id: 'c_1' } },
        { body: { op: 'withdraw', id: 'c_1' } },
        { body: { op: 'downgrade', id: 'c_1' } }
      )
    )
    expect(folded.entries[0]).toMatchObject({ state: 'proposed', weight: 'firm', version: 1 })
  })

  it('supersedes the named entry when its replacement is ratified, along a chain', () => {
    const folded = foldConsensus(
      events(propose('c_1', 'One'), ratify('c_1'), propose('c_2', 'Two', 'c_1'), ratify('c_2'), {
        by: 'owner',
        body: {
          op: 'supersede',
          id: 'c_2',
          newId: 'c_3',
          claim: 'Three',
          why: null,
          rejected: [],
          weight: 'working'
        }
      })
    )
    expect(folded.entries.map((entry) => [entry.id, entry.state, entry.supersededBy])).toEqual([
      ['c_1', 'superseded', 'c_2'],
      ['c_2', 'superseded', 'c_3'],
      ['c_3', 'active', null]
    ])
  })

  it('withdraws, downgrades firm to working, and records citations without a new version', () => {
    const folded = foldConsensus(
      events(
        propose('c_1', 'One'),
        ratify('c_1'),
        { by: 'owner', body: { op: 'downgrade', id: 'c_1' } },
        { body: { op: 'cite', id: 'c_1' } },
        propose('c_2', 'Two'),
        { by: 'owner', body: { op: 'withdraw', id: 'c_2' } }
      )
    )
    expect(folded.byId.get('c_1')).toMatchObject({ weight: 'working', version: 3 })
    expect(folded.byId.get('c_1')?.lastCitedAt).toBe('2026-12-01T03:00:00.000Z')
    expect(folded.byId.get('c_2')?.state).toBe('withdrawn')
  })

  it('settles two colliding signals with the chosen wording, or withdraws the record', () => {
    const chosen = foldConsensus(
      events(challenged('c_1'), {
        by: 'owner',
        body: {
          op: 'resolve',
          id: 'c_1',
          resolution: 'replaced',
          claim: 'It is 22 characters',
          note: null
        }
      })
    )
    expect(chosen.entries[0]).toMatchObject({ state: 'active', claim: 'It is 22 characters' })
    const dismissed = foldConsensus(
      events(challenged('c_1'), {
        by: 'owner',
        body: { op: 'resolve', id: 'c_1', resolution: 'not_conflict', claim: null, note: null }
      })
    )
    expect(dismissed.entries[0]).toMatchObject({ state: 'withdrawn', resolution: 'not_conflict' })
    expect(dismissed.entries[0]?.challenge?.fingerprint).toBe('f1')
  })

  it('returns a disputed entry to active in its own words when the owner keeps it', () => {
    const drafts = [propose('c_1', 'Original'), ratify('c_1'), challenged('c_1')]
    expect(foldConsensus(events(...drafts)).entries[0]).toMatchObject({
      state: 'conflicting',
      claim: 'Original'
    })
    const kept = foldConsensus(
      events(...drafts, {
        by: 'owner',
        body: { op: 'resolve', id: 'c_1', resolution: 'kept', claim: 'Other', note: 'Still true' }
      })
    )
    expect(kept.entries[0]).toMatchObject({
      state: 'active',
      claim: 'Original',
      keptNote: 'Still true'
    })
  })

  it('does not move the version for card and gate bookkeeping', () => {
    const folded = foldConsensus(
      events(challenged('c_1'), challenged('c_1', { bookkeeping: true }))
    )
    expect(folded.entries).toHaveLength(1)
    expect(folded.entries[0]?.version).toBe(1)
  })
})

describe('findConsensusEntry', () => {
  it('accepts the bare number, the hash form and the stable id', () => {
    const folded = foldConsensus(events(propose('c_1', 'One'), propose('c_2', 'Two')))
    expect(['2', '#2', 'c_2'].map((ref) => findConsensusEntry(folded, ref)?.id)).toEqual([
      'c_2',
      'c_2',
      'c_2'
    ])
    expect(findConsensusEntry(folded, '0')).toBeUndefined()
    expect(findConsensusEntry(folded, 'c_9')).toBeUndefined()
  })
})

describe('consensus views', () => {
  it('orders by citation, then by change, and counts what the cap leaves out', () => {
    const drafts = Array.from({ length: 13 }, (_, index) => [
      propose(`c_${index}`, `Claim ${index}`),
      ratify(`c_${index}`)
    ]).flat()
    const folded = foldConsensus(events(...drafts, { body: { op: 'cite', id: 'c_0' } }))
    const index = consensusIndexLines(folded, { nowMs: START + 30 * HOUR })
    expect(index.lines).toHaveLength(12)
    expect(index.more).toBe(1)
    expect(index.lines[0]).toMatch(/^#1 Claim 0 \(owner · \d+d ago\)$/)
    expect(index.lines[1]).toContain('#13 Claim 12')
  })

  it('drops a dormant entry from the index while it stays active in the ledger', () => {
    const folded = foldConsensus(events(propose('c_1', 'Old'), ratify('c_1')))
    const later = START + (CONSENSUS_DORMANT_DAYS + 2) * 24 * HOUR
    expect(consensusIndexLines(folded, { nowMs: later })).toEqual({ lines: [], more: 0 })
    expect(folded.entries[0]?.state).toBe('active')
  })

  it('renders one line per entry under its state', () => {
    const folded = foldConsensus(
      events(propose('c_1', 'Agreed'), ratify('c_1'), propose('c_2', 'Asked'), challenged('c_3'))
    )
    const markdown = renderConsensusMarkdown(folded, { nowMs: START + 5 * HOUR })
    expect(markdown.match(/^## .+$/gm)).toEqual(['## Conflicting', '## Active', '## Proposed'])
    expect(markdown).toContain('- #1 Agreed (2026-12-01)')
    expect(renderConsensusMarkdown(foldConsensus([]), { nowMs: START })).toContain(
      'Nothing agreed yet.'
    )
  })
})
