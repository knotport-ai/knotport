import { describe, expect, it } from 'vitest'
import {
  SIDEBAR_STARS_MAX,
  normalizeSidebarStars,
  parseSidebarPage,
  removeSidebarStars,
  sidebarPageAt,
  toggleSidebarStar,
  type SidebarStarKey
} from './sidebar-pages'

const full = Array.from({ length: SIDEBAR_STARS_MAX }, (_, i): SidebarStarKey => `bot:${i}`)

describe('sidebar pages', () => {
  it('falls back to Bots and stops at both ends', () => {
    expect(parseSidebarPage('groups')).toBe('groups')
    expect(parseSidebarPage('projects')).toBe('bots')
    expect(sidebarPageAt(-1)).toBe('bots')
    expect(sidebarPageAt(3)).toBe('groups')
  })
})

describe('sidebar stars', () => {
  it('drops saved keys of an unknown kind and repeats', () => {
    expect(normalizeSidebarStars(['bot:a', 'bot:a', 'repo:b', 'bot:', 4])).toEqual(['bot:a'])
    expect(normalizeSidebarStars('bot:a')).toEqual([])
  })

  it('adds at the end and removes in place', () => {
    expect(toggleSidebarStar(['bot:a'], 'person:b')).toEqual(['bot:a', 'person:b'])
    expect(toggleSidebarStar(['bot:a', 'person:b'], 'bot:a')).toEqual(['person:b'])
  })

  it('refuses a thirteenth but still removes from a full grid', () => {
    expect(toggleSidebarStar(full, 'group:new')).toBeNull()
    expect(toggleSidebarStar(full, 'bot:3')).toHaveLength(SIDEBAR_STARS_MAX - 1)
  })

  it('lets a star with nothing behind it make way for a new one', () => {
    const next = toggleSidebarStar(full, 'group:new', full.slice(1))
    expect(next).toHaveLength(SIDEBAR_STARS_MAX)
    expect(next).not.toContain('bot:0')
    expect(next?.at(-1)).toBe('group:new')
  })

  it('keeps the same list when nothing is removed', () => {
    expect(removeSidebarStars(full, ['bot:x'])).toBe(full)
    expect(removeSidebarStars(['bot:a', 'group:b'], ['group:b'])).toEqual(['bot:a'])
  })
})
