import { describe, expect, it } from 'vitest'
import type {
  AgentJournalItemBody,
  AgentJournalRenderItem
} from '../../../../shared/agent-session/journal/agent-session-journal-types'
import { journalItemRevisionValue } from './journal-item-fold'

type ToolBody = Extract<AgentJournalItemBody, { kind: 'tool-call' }>

const tool = (fields: Partial<ToolBody> & Pick<ToolBody, 'state'>): ToolBody => ({
  kind: 'tool-call',
  name: 'Bash',
  input: { command: 'pnpm test' },
  ...fields
})

function item(
  body: AgentJournalItemBody,
  revision: number,
  observedAt: number,
  fields: Partial<AgentJournalRenderItem> = {}
): AgentJournalRenderItem {
  return { itemId: 'call-1', revision, sequence: revision, observedAt, body, ...fields }
}

const completedAt = (value: AgentJournalRenderItem): number | undefined =>
  value.body.kind === 'tool-call' ? value.body.completedAt : undefined

describe('the end of a tool call', () => {
  const running = item(tool({ state: 'running' }), 0, 1_000)

  it('is when the host saw the call settle', () => {
    for (const state of ['completed', 'failed'] as const) {
      const settled = journalItemRevisionValue(running, item(tool({ state }), 1, 4_200))
      expect([settled.observedAt, completedAt(settled)]).toEqual([1_000, 4_200])
    }
  })

  it('is not set while the call still runs', () => {
    const update = journalItemRevisionValue(running, item(tool({ state: 'running' }), 1, 2_000))
    expect(completedAt(update)).toBeUndefined()
  })

  it('survives a later revision that only adds output', () => {
    const settled = journalItemRevisionValue(running, item(tool({ state: 'completed' }), 1, 4_200))
    const later = journalItemRevisionValue(settled, item(tool({ state: 'completed' }), 2, 9_000))
    expect(completedAt(later)).toBe(4_200)
  })

  it('stays unknown when recovery closes the row or nobody proved it', () => {
    const recovered = item(tool({ state: 'failed' }), 1, 90_000, { recovered: true })
    expect(completedAt(journalItemRevisionValue(running, recovered))).toBeUndefined()
    const unproven = item(tool({ state: 'failed', endedAs: 'unverifiable' }), 1, 90_000)
    expect(completedAt(journalItemRevisionValue(running, unproven))).toBeUndefined()
  })

  it('is taken from the writer that restates the start as the revision time', () => {
    const said = item(tool({ state: 'completed', completedAt: 3_300 }), 1, 1_000)
    expect(completedAt(journalItemRevisionValue(running, said))).toBe(3_300)
    const unsaid = item(tool({ state: 'completed' }), 1, 1_000)
    expect(completedAt(journalItemRevisionValue(running, unsaid))).toBeUndefined()
  })

  it('is not invented for a call first seen finished', () => {
    const finished = item(tool({ state: 'completed' }), 0, 1_000)
    const later = journalItemRevisionValue(finished, item(tool({ state: 'completed' }), 1, 5_000))
    expect(completedAt(later)).toBeUndefined()
  })
})
