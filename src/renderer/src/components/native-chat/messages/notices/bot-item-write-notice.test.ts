import { expect, it } from 'vitest'
import type { AgentJournalRenderItem } from '../../../../../../shared/agent-session/journal/agent-session-journal-types'
import { unresolvedItemWrite } from './bot-item-write-notice'

function result(
  head: string,
  command = 'knotport bot item add --title report --json'
): AgentJournalRenderItem {
  return {
    itemId: 'result',
    revision: 1,
    observedAt: 1,
    sequence: 2,
    body: {
      kind: 'tool-call',
      name: 'shell',
      state: 'completed',
      exitCode: 0,
      input: { command },
      output: { head, byteLength: head.length, digest: '', truncated: false }
    }
  }
}
it('reports an unsent item mutation even when the wrapper succeeded, ignoring reads and uncertain sends', () => {
  const failure = (requestSent: boolean) =>
    JSON.stringify({
      ok: false,
      error: { code: 'runtime_unavailable', data: { requestSent, itemTracking: 'not-sent' } }
    })
  expect(unresolvedItemWrite([result(failure(false))])).toBe(true)
  expect(unresolvedItemWrite([result(failure(true))])).toBe(false)
  expect(unresolvedItemWrite([result(failure(false), 'knotport bot item list')])).toBe(false)
  expect(unresolvedItemWrite([result('Item tracking failed. Connection unavailable.')])).toBe(true)
  expect(
    unresolvedItemWrite([
      result(failure(false)),
      { ...result(''), body: { kind: 'turn', state: 'running', startedAt: 2, turnId: 'new' } }
    ])
  ).toBe(false)
})
