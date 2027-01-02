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

const BODY = 'Zx9_'.repeat(8)
it.each([
  `knotport://invite/p_${BODY}`,
  `knotport://invite/g_${BODY}`,
  `knotport://invite/knotport_gi_${BODY}`,
  `knotport://join/knotport_gi_${BODY}`,
  `https://knotport.com/invite/g_${BODY}`,
  `https://allchat.knotport.com/claim/p_${BODY}`
])('takes %s as an invite and never as the address of an account', (url) => {
  const state = new DeepLinkState()
  const published: string[] = []
  expect(state.accepts(url)).toBe(true)
  state.capture(['--flag', url], (link) => published.push(link.kind))
  expect(published).toEqual(['invite'])
  expect(state.consumeUcpUri()).toBeNull()
  expect(state.consumeInvite()).toBe(url)
  expect(state.consumeInvite()).toBeNull()
})
it('ignores a broken invite instead of opening an account called invite', () => {
  const state = new DeepLinkState()
  expect(state.capture(['knotport://invite/notes', 'knotport://join/nope'])).toBe(false)
  expect(state.consumeUcpUri()).toBeNull()
})
it('still opens an account address', () => {
  const state = new DeepLinkState()
  state.capture(['knotport://noa/notes'])
  expect(state.consumeUcpUri()).toBe('knotport://noa/notes')
  expect(state.consumeInvite()).toBeNull()
})
it('keeps an invite through signing out and in, and hands it to the running app', () => {
  const state = new DeepLinkState()
  state.bindAccount('A')
  state.capture([`knotport://join/g_${BODY}`])
  state.endSession()
  state.bindAccount('B')
  expect(state.drainArguments()).toEqual([`knotport://join/g_${BODY}`])
})
it('hands an address too long for the service to the running app in its plain form', () => {
  const state = new DeepLinkState()
  state.capture([`https://knotport.com/invite/g_${BODY}?from=${'x'.repeat(600)}`])
  const handed = state.drainArguments()
  expect(handed).toEqual([`https://knotport.com/invite/g_${BODY}`])
  expect(new DeepLinkState().capture(handed)).toBe(true)
})
it('leaves other web addresses alone', () => {
  const state = new DeepLinkState()
  expect(state.accepts('https://knotport.com/@noa')).toBe(false)
  expect(state.capture([`https://example.com/invite/g_${BODY}`])).toBe(false)
})
