import { describe, expect, it } from 'vitest'
import {
  SIDEBAR_STARS_MAX,
  moveSidebarStar,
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

describe('moving a sidebar star', () => {
  it('moves a tile within a row and across rows', () => {
    const order: SidebarStarKey[] = ['bot:a', 'bot:b', 'bot:c', 'bot:d', 'person:e', 'group:f']
    expect(moveSidebarStar(order, 'bot:a', 'bot:c')).toEqual([
      'bot:b',
      'bot:c',
      'bot:a',
      'bot:d',
      'person:e',
      'group:f'
    ])
    expect(moveSidebarStar(order, 'group:f', 'bot:b')).toEqual([
      'bot:a',
      'group:f',
      'bot:b',
      'bot:c',
      'bot:d',
      'person:e'
    ])
  })

  it('moves nothing onto itself or with a key that is not drawn', () => {
    const order: SidebarStarKey[] = ['bot:a', 'bot:b', 'bot:c']
    expect(moveSidebarStar(order, 'bot:a', 'bot:a')).toBeNull()
    expect(moveSidebarStar(order, 'bot:x', 'bot:a')).toBeNull()
    expect(moveSidebarStar(order, 'bot:a', 'bot:b', ['bot:a', 'bot:c'])).toBeNull()
    expect(moveSidebarStar(order, 'bot:b', 'bot:a', ['bot:a', 'bot:c'])).toBeNull()
  })

  it('keeps a star the grid cannot draw in its place, so it returns between the same neighbours', () => {
    const order: SidebarStarKey[] = [
      'bot:gone',
      'bot:a',
      'group:loading',
      'bot:b',
      'bot:c',
      'person:x'
    ]
    const drawn: SidebarStarKey[] = ['bot:a', 'bot:b', 'bot:c']
    const next = moveSidebarStar(order, 'bot:c', 'bot:a', drawn)
    expect(next).toEqual(['bot:gone', 'bot:c', 'group:loading', 'bot:a', 'bot:b', 'person:x'])
    // Once it loads, the group draws second, after the tile now in front of it.
    const loaded = next!.filter((star) => star !== 'bot:gone' && star !== 'person:x')
    expect(loaded).toEqual(['bot:c', 'group:loading', 'bot:a', 'bot:b'])
  })

  it('stars after a move at the end, unstars in place, and still frees an undrawn slot when full', () => {
    const moved = moveSidebarStar(['bot:a', 'bot:b', 'bot:c'], 'bot:c', 'bot:a')!
    expect(moved).toEqual(['bot:c', 'bot:a', 'bot:b'])
    expect(toggleSidebarStar(moved, 'group:new')).toEqual(['bot:c', 'bot:a', 'bot:b', 'group:new'])
    expect(toggleSidebarStar(moved, 'bot:a')).toEqual(['bot:c', 'bot:b'])
    const reordered = moveSidebarStar(full, 'bot:11', 'bot:1', full.slice(1))!
    expect(reordered.slice(0, 3)).toEqual(['bot:0', 'bot:11', 'bot:1'])
    expect(reordered).toHaveLength(SIDEBAR_STARS_MAX)
    const replaced = toggleSidebarStar(reordered, 'group:new', full.slice(1))
    expect(replaced).toEqual([...reordered.filter((star) => star !== 'bot:0'), 'group:new'])
    expect(toggleSidebarStar(reordered, 'group:new')).toBeNull()
  })
})
