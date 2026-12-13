import { afterEach, describe, expect, it } from 'vitest'
import { DEFAULT_CHIEF_OF_STAFF_CONFIG } from '../../../../shared/bots/chief-of-staff-policy'
import {
  CHIEF_OF_STAFF_AVATAR_STATES,
  DEFAULT_CHIEF_OF_STAFF_SPRITES,
  mapWorktreeStatusToCosAvatarState,
  registerChiefOfStaffAvatarProvider,
  resetChiefOfStaffAvatarProvider,
  resolveChiefOfStaffAvatar
} from './chief-of-staff-avatar'

describe('chief-of-staff pluggable pixel-cartoon avatar', () => {
  afterEach(() => {
    resetChiefOfStaffAvatarProvider()
  })

  const tomorrow = {
    id: 'cos-1',
    name: 'Tomorrow',
    chiefOfStaff: DEFAULT_CHIEF_OF_STAFF_CONFIG
  }
  const regularBot = { id: 'bot-2', name: 'DevBot' }

  it('returns distinct pixelated placeholder sprites across all 4 reactive states for Chief-of-Staff bots', () => {
    const seenSrcs = new Set<string>()
    for (const state of CHIEF_OF_STAFF_AVATAR_STATES) {
      const frame = resolveChiefOfStaffAvatar(tomorrow, state)
      expect(frame).not.toBeNull()
      expect(frame!.pixelated).toBe(true)
      expect(frame!.state).toBe(state)
      expect(frame!.src).toBe(DEFAULT_CHIEF_OF_STAFF_SPRITES[state])
      seenSrcs.add(frame!.src)
    }
    expect(seenSrcs.size).toBe(4)
    expect(resolveChiefOfStaffAvatar(regularBot, 'idle')).toBeNull()
  })

  it('supports registering a custom pluggable anime avatar provider and resetting back to default', () => {
    registerChiefOfStaffAvatarProvider(({ state }) => ({
      src: `https://assets.example.com/tomorrow-${state}.png`,
      pixelated: true,
      state,
      accentClass: 'ring-1 ring-primary'
    }))

    const working = resolveChiefOfStaffAvatar(tomorrow, 'working')
    expect(working).toEqual({
      src: 'https://assets.example.com/tomorrow-working.png',
      pixelated: true,
      state: 'working',
      accentClass: 'ring-1 ring-primary'
    })

    resetChiefOfStaffAvatarProvider()
    expect(resolveChiefOfStaffAvatar(tomorrow, 'working')?.src).toBe(
      DEFAULT_CHIEF_OF_STAFF_SPRITES.working
    )
  })

  it('maps worktree statuses to Grokbot-style reactive avatar states', () => {
    expect(mapWorktreeStatusToCosAvatarState('working', false)).toBe('working')
    expect(mapWorktreeStatusToCosAvatarState('monitoring', false)).toBe('working')
    expect(mapWorktreeStatusToCosAvatarState('inactive', true)).toBe('working')
    expect(mapWorktreeStatusToCosAvatarState('permission', false)).toBe('needs-you')
    expect(mapWorktreeStatusToCosAvatarState('failed', false)).toBe('needs-you')
    expect(mapWorktreeStatusToCosAvatarState('interrupted', false)).toBe('needs-you')
    expect(mapWorktreeStatusToCosAvatarState('done', false)).toBe('done')
    expect(mapWorktreeStatusToCosAvatarState('inactive', false)).toBe('idle')
    expect(mapWorktreeStatusToCosAvatarState(null, false)).toBe('idle')
  })
})
