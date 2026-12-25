// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { SidebarStarKey } from '../../../../../shared/sidebar-list/sidebar-pages'
import { createUIStore } from './ui-slice-test-harness'

const KEY = 'knotport:sidebar-stars:v1'
const saved = (): unknown => JSON.parse(window.localStorage.getItem(KEY) ?? 'null')

beforeEach(() => window.localStorage.clear())
afterEach(() => window.localStorage.clear())

it('saves a moved tile and reads the same order back after a restart', () => {
  const stars: SidebarStarKey[] = ['bot:h1:a', 'person:p1', 'group:g1', 'bot:h1:gone']
  window.localStorage.setItem(KEY, JSON.stringify(stars))
  const store = createUIStore()
  store.getState().setResolvedSidebarStars(stars.slice(0, 3))

  expect(store.getState().moveSidebarStar('group:g1', 'bot:h1:a')).toBe(true)
  const moved = ['group:g1', 'bot:h1:a', 'person:p1', 'bot:h1:gone']
  expect(store.getState().sidebarStars).toEqual(moved)
  expect(saved()).toEqual(moved)

  const restarted = createUIStore()
  expect(restarted.getState().sidebarStars).toEqual(moved)
})

it('leaves the saved order alone when nothing moves', () => {
  const stars: SidebarStarKey[] = ['bot:h1:a', 'person:p1']
  window.localStorage.setItem(KEY, JSON.stringify(stars))
  const store = createUIStore()
  store.getState().setResolvedSidebarStars(stars)
  window.localStorage.removeItem(KEY)
  expect(store.getState().moveSidebarStar('bot:h1:a', 'bot:h1:a')).toBe(false)
  expect(store.getState().moveSidebarStar('bot:h1:a', 'group:missing')).toBe(false)
  expect(saved()).toBeNull()
  expect(store.getState().sidebarStars).toEqual(stars)
})
