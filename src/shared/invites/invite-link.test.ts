import { describe, expect, it } from 'vitest'
import { parseUcpAddress } from '../ucp/ucp-address'
import {
  inviteWebUrl,
  parseInviteAddress,
  parseInviteDeepLink,
  parseInviteInput,
  publicProfileUrl
} from './invite-link'

const BODY = `${'Ab3_-'.repeat(6)}xy`
const PERSONAL = `p_${BODY}`
const GROUP = `g_${BODY}`
const OLD_GROUP = `knotport_gi_${BODY}`

describe('invite links', () => {
  it.each([
    [`knotport://invite/${PERSONAL}`, PERSONAL],
    [`knotport://invite/${GROUP}`, GROUP],
    [`knotport://invite/${OLD_GROUP}`, OLD_GROUP],
    [`knotport://join/${OLD_GROUP}`, OLD_GROUP],
    [`knotport://join/${GROUP}/`, GROUP],
    [`KNOTPORT://Invite/${PERSONAL}`, PERSONAL]
  ])('reads %s', (link, token) => {
    expect(parseInviteDeepLink(link)).toBe(token)
  })

  it.each([
    'knotport://invite',
    'knotport://invite/short',
    `knotport://invite/${PERSONAL}x`,
    `knotport://invite/x_${BODY}`,
    `knotport://bots/${PERSONAL}`,
    `https://knotport.com/invite/${PERSONAL}`
  ])('reads no app link from %s', (link) => {
    expect(parseInviteDeepLink(link)).toBeNull()
  })

  it.each([
    `https://knotport.com/invite/${PERSONAL}`,
    `https://www.knotport.com/invite/${PERSONAL}/?utm=x#top`,
    `https://allchat.knotport.com/claim/${PERSONAL}`,
    `knotport://invite/${PERSONAL}`
  ])('reads the address %s', (link) => {
    expect(parseInviteAddress(link)).toBe(PERSONAL)
  })

  it.each([
    `http://knotport.com/invite/${PERSONAL}`,
    `https://knotport.com.example.org/invite/${PERSONAL}`,
    `https://knotport.com@example.org/invite/${PERSONAL}`,
    `https://knotport.com:8443/invite/${PERSONAL}`,
    `https://knotport.com/claim/${PERSONAL}`,
    `https://allchat.knotport.com/invite/${PERSONAL}`
  ])('leaves %s alone', (link) => {
    expect(parseInviteAddress(link)).toBeNull()
  })

  it('reads what a person typed or pasted', () => {
    // The service gets the text as it was written; the key says which invite it is.
    const invite = (text: string, key: string) => ({ kind: 'invite', invite: text, key })
    const url = `https://knotport.com/invite/${GROUP}`
    expect(parseInviteInput(`  ${GROUP}\n`)).toEqual(invite(GROUP, GROUP))
    expect(parseInviteInput(`Join us: <${url}>.`)).toEqual(invite(url, GROUP))
    expect(parseInviteInput(`knotport.com/invite/${GROUP}`)).toEqual(
      invite(`knotport.com/invite/${GROUP}`, GROUP)
    )
    for (const code of ['H6B9-6BX4', 'h6b9-6bx4', 'h6b96bx4', ' H6B9 6BX4 ']) {
      expect(parseInviteInput(code)).toEqual(invite(code.trim(), 'H6B9-6BX4'))
    }
    // Longer than the service reads.
    expect(parseInviteInput(`${url}?from=${'x'.repeat(600)}`)).toEqual(invite(url, GROUP))
    // The code alphabet has no 0, O, 1, I, L or U.
    expect(parseInviteInput('H6B9-6BXO')).toBeNull()
    expect(parseInviteInput('hello there')).toBeNull()
    expect(parseInviteInput('')).toBeNull()
  })

  it('reads a public profile as a person, never as an invite', () => {
    expect(parseInviteInput('https://knotport.com/@Noa')).toEqual({
      kind: 'profile',
      handle: 'noa'
    })
    // The form earlier releases copied.
    expect(parseInviteInput('https://knotport.com/invite/noa')).toEqual({
      kind: 'profile',
      handle: 'noa'
    })
  })

  it('writes only website addresses for sharing', () => {
    expect(inviteWebUrl(GROUP)).toBe(`https://knotport.com/invite/${GROUP}`)
    expect(publicProfileUrl('@Noa')).toBe('https://knotport.com/@noa')
    expect(publicProfileUrl('123456789')).toBeNull()
    expect(publicProfileUrl(null)).toBeNull()
  })

  it.each(['invite', 'join', 'claim', 'contact', 'add-friend'])(
    'never reads knotport://%s/… as the address of an account',
    (word) => {
      expect(parseUcpAddress(`knotport://${word}/${PERSONAL}`).ok).toBe(false)
      expect(parseUcpAddress(`knotport://${word}/notes`).ok).toBe(false)
    }
  )
})
