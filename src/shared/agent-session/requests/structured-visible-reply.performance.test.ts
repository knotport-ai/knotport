import { expect, it } from 'vitest'
import type { AgentJournalRenderItem } from '../journal/agent-session-journal-types'
import { structuredVisibleReply } from './structured-visible-reply'
import { replyTurnRows, say, tool } from './structured-visible-reply.test-fixture'

// #384: a quiet tail is read over its own turn's rows, so a long run of them stays linear.
function readQuietTails(turns: number) {
  let reads = 0
  const rows = replyTurnRows([
    { id: 'answered', rows: [say('Synthetic answer.')] },
    ...Array.from({ length: turns }, (_, n) => ({
      id: `quiet-${n}`,
      rows: [say('Checking.'), tool, say('NO_REPLY')]
    }))
  ]).map((row): AgentJournalRenderItem => {
    const { turnScope } = row
    return Object.defineProperty({ ...row }, 'turnScope', {
      get: () => {
        reads += 1
        return turnScope
      }
    })
  })
  return { observedTurnId: structuredVisibleReply(rows)?.observedTurnId, reads }
}

it('reads each quiet tail once on the way back to the newest reply', () => {
  const short = readQuietTails(1_000)
  const long = readQuietTails(2_000)
  expect(short.observedTurnId).toBe('answered')
  expect(long.observedTurnId).toBe('answered')
  expect(long.reads).toBeLessThan(short.reads * 2.2)
})
