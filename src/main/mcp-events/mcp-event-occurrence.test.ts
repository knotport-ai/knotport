import { describe, expect, it } from 'vitest'
import { keptCursor, MCP_EVENT_SIZES, mcpEventOccurrenceOf } from './mcp-event-occurrence'

const NOW = Date.UTC(2026, 11, 28, 12)

function kept(sent: { eventId?: string; timestamp?: string; data?: Record<string, unknown> }) {
  return mcpEventOccurrenceOf(
    { eventId: 'one', timestamp: new Date(NOW).toISOString(), data: {}, ...sent },
    NOW
  )
}

describe('what is kept of an event', () => {
  it('drops data over the limit, counted in bytes, and keeps the rest', () => {
    const room = MCP_EVENT_SIZES.dataBytes - '{"text":""}'.length
    const data = { text: 'x'.repeat(room) }
    expect(kept({ data }).dataJson).toBe(JSON.stringify(data))
    expect(kept({ data: { text: 'x'.repeat(room + 1) } })).toEqual({
      eventId: 'one',
      occurredAt: NOW,
      ageMs: 0,
      dataJson: null
    })
    expect(kept({ data: { text: '\u20ac'.repeat(room / 2) } }).dataJson).toBeNull()
  })

  it('drops data nested too deep to be passed between threads, whatever its size', () => {
    const inside = (levels: number): Record<string, unknown> =>
      JSON.parse(`{"a":${'['.repeat(levels)}${']'.repeat(levels)}}`)
    const deepest = inside(MCP_EVENT_SIZES.dataDepth - 1)
    expect(kept({ data: deepest }).dataJson).toBe(JSON.stringify(deepest))
    expect(kept({ data: inside(MCP_EVENT_SIZES.dataDepth) }).dataJson).toBeNull()
    expect(kept({ data: inside(10_000) })).toMatchObject({ eventId: 'one', dataJson: null })
  })

  it('still tells repeats of an overlong id apart from new events', () => {
    const long = 'e'.repeat(5_000)
    const { eventId } = kept({ eventId: `${long}1` })
    expect(eventId.length).toBeLessThan(100)
    expect(kept({ eventId: `${long}1` }).eventId).toBe(eventId)
    expect(kept({ eventId: `${long}2` }).eventId).not.toBe(eventId)
  })

  it('takes a time it cannot read, or one still to come, for now', () => {
    expect(kept({ timestamp: 'soon' })).toMatchObject({ occurredAt: null, ageMs: 0 })
    expect(kept({ timestamp: new Date(NOW + 5_000).toISOString() }).ageMs).toBe(0)
    expect(kept({ timestamp: new Date(NOW - 5_000).toISOString() }).ageMs).toBe(5_000)
  })

  it('keeps a cursor up to its limit and none beyond, never part of one', () => {
    const longest = 'c'.repeat(MCP_EVENT_SIZES.cursorBytes)
    expect(keptCursor(longest)).toBe(longest)
    expect(keptCursor(`${longest}c`)).toBeNull()
    expect(keptCursor(null)).toBeNull()
  })
})
