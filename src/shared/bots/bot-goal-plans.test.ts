import { expect, it } from 'vitest'
import { goalPlanLineEnd } from './bot-goal-plans'

const NOW = 1_000_000

it('says how a line of a plan stands, and nothing while it waits', () => {
  const presented = { state: 'presented' as const, snoozedUntil: null }
  const end = (
    ...[standing, proposal]: [
      Parameters<typeof goalPlanLineEnd>[0]['standing'],
      Parameters<typeof goalPlanLineEnd>[0]['proposal']?
    ]
  ) => goalPlanLineEnd({ standing, proposal }, NOW)
  expect(end('waiting', presented)).toBeNull()
  expect(end('applied', { state: 'accepted' })).toBe('outcome')
  expect(end('settled', { state: 'declined' })).toBe('outcome')
  expect(end('applied', { ...presented, snoozedUntil: NOW + 1 })).toBe('snoozed')
  // Put off, and back since: this plan still answered it.
  expect(end('applied', { ...presented, snoozedUntil: NOW })).toBe('answered')
  expect(end('applied')).toBe('answered')
  // Confirmed, but its bot has not begun: it waits again, or is put off since, or something else has it.
  expect(end('unstarted', presented)).toBe('unstarted')
  expect(end('unstarted', { ...presented, snoozedUntil: NOW + 1 })).toBe('unstarted')
  expect(end('unstarted')).toBe('unstarted')
  expect(end('unstarted', { state: 'withdrawn' })).toBe('outcome')
  expect(end('settled', presented)).toBe('answered')
  // Its goal ended, whatever its own row says.
  expect(end('archived', { state: 'withdrawn' })).toBe('archived')
  expect(end('paused', presented)).toBe('paused')
  expect(end('changed', presented)).toBe('changed')
  expect(end('gone')).toBe('gone')
})
