import { expect, it } from 'vitest'
import { isPlainMailto } from './plain-mailto'

it('allows a single explicit recipient without OS mail client arguments', () => {
  expect(isPlainMailto('MAILTO:dev+review@team.example.org')).toBe(true)
  for (const href of [
    'test@example.com',
    'mailto:test@example.com?attach=/tmp/file',
    'mailto:test@example.com?bcc=other@example.com',
    'mailto:test@example.com,other@example.com',
    'mailto:test@example.com%0Abcc:other@example.com',
    'mailto:test@example.com\n',
    'mailto://test@example.com',
    'file:///tmp/mail'
  ]) {
    expect(isPlainMailto(href)).toBe(false)
  }
})
