import { expect, it } from 'vitest'
import { DeepLinkState } from './deep-link-state'
const links = ['knotport://bots/share/private', 'knotport://skills/share/skill']
it('never delivers pending shares after a sign-out or account change', () => {
  const state = new DeepLinkState()
  state.bindAccount('A')
  expect(state.capture(links)).toBe(true)
  state.endSession()
  state.bindAccount('B')
  expect(state.drainArguments()).toEqual([])
  state.capture(links)
  expect(state.consumeSkillShare()).toBe('skill')
  state.bindAccount('A')
  expect(state.consumeBotShare()).toBeNull()
})
it('stops a batch on a reentrant logout and preserves initial review', () => {
  const state = new DeepLinkState()
  state.capture(links)
  state.bindAccount('A')
  expect(state.consumeBotShare()).toBe('private')
  expect(state.consumeSkillShare()).toBe('skill')
  state.capture(['knotport://bots/share/new', 'knotport://skills/share/new'], () =>
    state.endSession()
  )
  expect(state.drainArguments()).toEqual([])
})
