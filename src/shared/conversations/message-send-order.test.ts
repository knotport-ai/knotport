import { describe, expect, it } from 'vitest'
import { orderTranscriptMessages } from './message-send-order'

type Row = { id: string; serverSeq: number | null; createdAt: string }

const ids = (rows: readonly Row[]): string[] => rows.map((row) => row.id)

describe('orderTranscriptMessages', () => {
  it('keeps an unsent row at its send time, with newer server rows below it', () => {
    const sent: Row = { id: 'sent', serverSeq: 1, createdAt: '2026-12-11T10:02:00.000000Z' }
    const failed: Row = { id: 'failed', serverSeq: null, createdAt: '2026-12-11T10:08:00.000Z' }
    const reply: Row = { id: 'reply', serverSeq: 2, createdAt: '2026-12-11T10:11:00.123456Z' }
    const queued: Row = { id: 'queued', serverSeq: null, createdAt: '2026-12-11T10:12:00.000Z' }

    expect(ids(orderTranscriptMessages([queued, reply, failed, sent]))).toEqual([
      'sent',
      'failed',
      'reply',
      'queued'
    ])
  })

  it('returns the same array when the rows are already in order', () => {
    const rows: Row[] = [
      { id: 'a', serverSeq: 1, createdAt: '2026-12-11T10:00:00.000Z' },
      { id: 'b', serverSeq: null, createdAt: '2026-12-11T10:01:00.000Z' },
      { id: 'c', serverSeq: 2, createdAt: '2026-12-11T10:02:00.000Z' }
    ]
    expect(orderTranscriptMessages(rows)).toBe(rows)
  })
})
