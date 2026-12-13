import { describe, expect, it } from 'vitest'
import {
  buildGroupSenderColorMap,
  getGroupSenderColor,
  GROUP_RAIL_MEMBER_PALETTE,
  hashGroupSenderHueIndex
} from './group-rail-sender-color'

describe('group-rail-sender-color', () => {
  it('assigns crisp foreground ink to self regardless of senderId', () => {
    const map = buildGroupSenderColorMap([
      { senderId: 'acct-self', senderRole: 'self' },
      { senderId: 'acct-alice', senderRole: 'member' }
    ])
    const selfColor = getGroupSenderColor('acct-self', 'self', map)
    expect(selfColor.name).toBe('self')
    expect(selfColor.hueIndex).toBeNull()
    expect(selfColor.tickIdleClass).toBe('bg-foreground/75')
    expect(selfColor.tickActiveClass).toBe('bg-foreground')
  })

  it('deterministically assigns the same hue to the same member regardless of input order', () => {
    const forward = buildGroupSenderColorMap([
      { senderId: 'acct-alice', senderRole: 'member' },
      { senderId: 'acct-bob', senderRole: 'member' },
      { senderId: 'acct-carol', senderRole: 'member' }
    ])
    const reversed = buildGroupSenderColorMap([
      { senderId: 'acct-carol', senderRole: 'member' },
      { senderId: 'acct-bob', senderRole: 'member' },
      { senderId: 'acct-alice', senderRole: 'member' }
    ])

    expect(getGroupSenderColor('acct-alice', 'member', forward).hueIndex).toBe(
      getGroupSenderColor('acct-alice', 'member', reversed).hueIndex
    )
    expect(getGroupSenderColor('acct-bob', 'member', forward).hueIndex).toBe(
      getGroupSenderColor('acct-bob', 'member', reversed).hueIndex
    )
    expect(getGroupSenderColor('acct-carol', 'member', forward).hueIndex).toBe(
      getGroupSenderColor('acct-carol', 'member', reversed).hueIndex
    )
  })

  it('avoids hue collisions among active group members up to the palette size', () => {
    const baseHue = hashGroupSenderHueIndex('collision-seed-0')
    const collidingIds: string[] = []
    let candidate = 0
    while (collidingIds.length < GROUP_RAIL_MEMBER_PALETTE.length) {
      const id = `collision-member-${candidate}`
      if (hashGroupSenderHueIndex(id) === baseHue) {
        collidingIds.push(id)
      }
      candidate += 1
    }

    const map = buildGroupSenderColorMap(
      collidingIds.map((senderId) => ({ senderId, senderRole: 'member' as const }))
    )
    const assigned = collidingIds.map((id) => getGroupSenderColor(id, 'member', map).hueIndex)
    expect(new Set(assigned).size).toBe(GROUP_RAIL_MEMBER_PALETTE.length)
  })

  it('assigns neutral bot styling for bot-originated standalone items', () => {
    const map = buildGroupSenderColorMap([{ senderId: 'bot-reviewer', senderRole: 'bot' }])
    const botColor = getGroupSenderColor('bot-reviewer', 'bot', map)
    expect(botColor.name).toBe('bot')
    expect(botColor.hueIndex).toBeNull()
  })
})
