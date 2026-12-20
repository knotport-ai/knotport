import { describe, expect, it } from 'vitest'
import { BOT_AGENTS } from '../../shared/bot-types'
import { lookAroundSupported } from '../../shared/bots/bot-look-around'
import { evaluateConsolidationTrigger } from './memory/consolidator'

describe('background runs by agent', () => {
  it.each(BOT_AGENTS)(
    '%s supports sleep-time consolidation; Look around only on Claude Code and Codex',
    (agent) => {
      const now = new Date(2026, 10, 21, 3, 15).getTime()
      const trigger = evaluateConsolidationTrigger({
        now,
        lastActivityAt: now - 30 * 60_000,
        state: {},
        activeCount: 120,
        renderedBytes: 8_000,
        exactDupCount: 0,
        expiredFactCount: 0,
        manual: true
      })
      expect(trigger.allowed).toBe(true)
      expect(lookAroundSupported(agent)).toBe(agent === 'claude' || agent === 'codex')
    }
  )
})
