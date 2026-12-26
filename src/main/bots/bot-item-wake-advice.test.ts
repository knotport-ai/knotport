// A bot leaving an item Waiting hears whether anything will wake it for that item, and how to set a wake.
import { describe, expect, it } from 'vitest'
import type { BotItemLinkView } from '../../shared/bots/bot-items'
import { botItemNoWakeAdvice } from './bot-item-wake-advice'

const wake: BotItemLinkView = { kind: 'automation', ref: 'a1', name: 'PR', active: true }

describe('the no-wake advice', () => {
  it('names the check-back and the wakes for a Waiting item nothing will move', () => {
    const advice = botItemNoWakeAdvice({ number: 9, status: 'waiting', links: [] }, 'Scout')
    expect(advice?.codes).toEqual(['no_wake'])
    expect(advice?.tip).toContain('Nothing will wake you for item 9; Knotport checks back in 4h.')
    expect(advice?.tip).toContain('automations watch-pr <owner/repo#n> --bot "Scout" --item 9')
    expect(advice?.tip).toContain('automations create --bot "Scout" --item 9 --once --by <time>')
  })

  it('says nothing once a wake is linked, or for an item not Waiting', () => {
    expect(botItemNoWakeAdvice({ number: 9, status: 'waiting', links: [wake] }, 'Scout')).toBeNull()
    expect(botItemNoWakeAdvice({ number: 9, status: 'working', links: [] }, 'Scout')).toBeNull()
  })
})
