import { expect, it } from 'vitest'
import { structuredVisibleReply } from './structured-visible-reply'
import { boundary, replyTurnRows, say, think, tool } from './structured-visible-reply.test-fixture'

const older = { id: 'older', rows: [say('Earlier answer.')] }

// #384: the answer was the turn's reply, so a trailing marker after a wakeup cannot hide it.
it('reads an answer a reply boundary, a tool call and a quiet marker follow in its turn', () => {
  const rows = replyTurnRows([
    older,
    {
      id: 'newer',
      rows: [think, tool, say('Synthetic answer.'), boundary, tool, say('\n\nNO_REPLY')]
    }
  ])
  // The turn settled when its last row arrived.
  expect(structuredVisibleReply(rows)).toEqual({
    observedTurnId: 'newer',
    observedTurnAt: rows.at(-1)!.observedAt
  })
})

it('keeps a marker that ends rows without a turn scope as the turn’s last word', () => {
  const rows = replyTurnRows([
    older,
    { id: 'newer', rows: [say('Synthetic answer.'), say('NO_REPLY')] }
  ]).map((row) => (row.itemId.startsWith('newer-') ? { ...row, turnScope: undefined } : row))
  expect(structuredVisibleReply(rows)?.observedTurnId).toBe('older')
})
