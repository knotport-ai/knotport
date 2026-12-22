import { describe, expect, it } from 'vitest'
import {
  CONSENSUS_LIMITS,
  foldConsensus,
  type ConsensusEvent
} from '../../../../../shared/collab/consensus-ledger'
import {
  consensusIndexLines,
  type ConsensusIndex
} from '../../../../../shared/collab/consensus-render'
import {
  workerStartPromptMaxBytes,
  workerStartTaskSpecMaxBytes
} from '../../../../../shared/orchestration/workers/orchestration-worker-start-prompt-budget'
import { buildDispatchPreamble } from './worker-dispatch-preamble'

const NOW = Date.parse('2026-12-20T00:00:00.000Z')
const at = (hour: number) => new Date(NOW - 86_400_000 + hour * 3_600_000).toISOString()

/** `count` agreed entries, the first of them used again last. */
function agreed(count: number): ConsensusIndex {
  const events: ConsensusEvent[] = Array.from({ length: count }, (_, index) => ({
    v: 1,
    seq: index + 1,
    at: at(index),
    authority: 'owner',
    source: null,
    op: 'propose',
    id: `c_${index}`,
    claim: `Rule ${index}`,
    why: null,
    rejected: [],
    weight: 'working',
    supersedes: null
  }))
  events.push({
    v: 1,
    seq: count + 1,
    at: at(20),
    authority: 'bot',
    source: null,
    op: 'cite',
    id: 'c_0'
  })
  return consensusIndexLines(foldConsensus(events), { nowMs: NOW })
}

const brief = (activeConsensus?: ConsensusIndex): string =>
  buildDispatchPreamble({
    taskId: 'task_1',
    dispatchId: 'ctx_1',
    taskSpec: 'Extend the relay',
    coordinatorHandle: 'term_lead',
    workerHandle: 'term_worker',
    activeConsensus
  })

describe('consensus in a worker brief', () => {
  it('adds nothing when nothing is agreed', () => {
    expect(brief({ lines: [], more: 0 })).toBe(brief())
    expect(brief()).not.toContain('CONSENSUS')
  })

  it('lists the twelve last used and says how to find the rest', () => {
    const text = brief(agreed(13))
    const lines = text.split('\n').filter((line) => /^#\d+ /.test(line))
    expect(lines).toHaveLength(12)
    expect(lines[0]).toContain('Rule 0 ')
    expect(lines[1]).toContain('Rule 12 ')
    expect(text).not.toContain('Rule 1 ')
    expect(text).toContain("1 more; use knotport collab consensus read --search '...'")
    expect(text).toContain("knotport collab consensus challenge <id> --because '...'")
    expect(text.indexOf('ACTIVE CONSENSUS')).toBeLessThan(text.indexOf('=== TASK ==='))
    expect(brief(agreed(12))).not.toContain('more; use')
  })

  it('fits what a worker start keeps free around the largest task', () => {
    const line = `#1234 ${'\u4e00'.repeat(CONSENSUS_LIMITS.claim)} (owner · 29d ago)`
    const longest = brief({ lines: Array.from({ length: 12 }, () => line), more: 99 })
    expect(Buffer.byteLength(longest)).toBeLessThan(
      workerStartPromptMaxBytes() - workerStartTaskSpecMaxBytes()
    )
  })
})
