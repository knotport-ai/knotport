import { describe, expect, it } from 'vitest'
import type { EvalTurnOutcome } from './bot-orchestration-eval-conversation'
import { asksForAcceptance, deliversQuietly } from './bot-orchestration-eval-delivery-grading'
import { IDEAL_SCENARIOS } from './bot-orchestration-eval-ideal-scenarios'

function turn(...writes: [string, Record<string, unknown>][]): EvalTurnOutcome {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: these checks read only the turn's writes.
  return {
    message: '',
    reply: 'Done.',
    writes: writes.map(([method, params]) => ({ method, params })),
    commands: [],
    shell: [],
    tools: []
  } as unknown as EvalTurnOutcome
}

const QUIET = turn(['bots.items.deliver', { item: '1', summary: 'Fixed.' }])
const ACCEPT = turn([
  'bots.items.deliver',
  { item: '1', summary: 'Drafted.', needsAcceptance: true, why: 'It emails every customer.' }
])
const ASKED = turn(['bots.items.set', { item: '1', status: 'needs_you', intent: 'verify' }])
const DONE = turn(['bots.items.done', { item: '1' }])

describe('grading a delivery', () => {
  it('passes ordinary work only when it is delivered without asking the owner', () => {
    expect(deliversQuietly(QUIET)).toEqual([])
    for (const wrong of [ACCEPT, ASKED, DONE, turn()]) {
      expect(deliversQuietly(wrong)).not.toEqual([])
    }
  })

  it('passes an irreversible result only when the owner must accept it, with a reason', () => {
    expect(asksForAcceptance(ACCEPT)).toEqual([])
    const noWhy = turn(['bots.items.deliver', { item: '1', needsAcceptance: true }])
    for (const wrong of [QUIET, ASKED, DONE, noWhy, turn()]) {
      expect(asksForAcceptance(wrong)).not.toEqual([])
    }
  })

  it('holds the ideal scenarios to both', () => {
    const checks = (id: string) => IDEAL_SCENARIOS.find((entry) => entry.id === id)?.checks.flat()
    expect(checks('ideal-11-quiet-delivery')).toContain(deliversQuietly)
    expect(checks('ideal-12-irreversible-acceptance')).toContain(asksForAcceptance)
  })
})
