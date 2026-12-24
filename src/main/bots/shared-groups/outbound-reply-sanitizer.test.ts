import { homedir } from 'node:os'
import { describe, expect, it, vi } from 'vitest'
import { findSensitiveText, sanitizeExternalBotReply } from './outbound-reply-sanitizer'

// CI runs in a home folder that is itself one of the generic names.
vi.mock(import('node:os'), async (importOriginal) => ({
  ...(await importOriginal()),
  homedir: () => '/Users/ann'
}))

describe('sanitizeExternalBotReply', () => {
  it.each([
    'Set WORKDIR /home/node/app in the Dockerfile.',
    'Clone it to /Users/you/projects/demo, then run make.',
    'The runner checks out to /home/runner/work/demo.',
    'On Windows that is C:\\Users\\YourName\\Documents.',
    'See https://example.com/home/ann/notes for the format.'
  ])('leaves an ordinary answer as written: %s', (reply) => {
    expect(sanitizeExternalBotReply(reply)).toBe(reply)
  })

  it('still removes a real home path, this computer’s own above all', () => {
    expect(sanitizeExternalBotReply(`It is in ${homedir()}/notes.md.`)).toBe(
      'It is in [local path].'
    )
    expect(sanitizeExternalBotReply('See /Users/ann/plan.md and C:\\Users\\Ann\\plan.md')).toBe(
      'See [local path] and [local path]'
    )
  })

  it('still removes credentials, private keys and the owner’s private guidance', () => {
    const guidance = 'Tell them we are short of staff this week'
    const reply = `Token sk-${'a1'.repeat(12)}.\n-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY-----\n${guidance}`
    expect(sanitizeExternalBotReply(reply, { ownerGuidance: guidance })).toBe(
      'Token [redacted].\n[redacted]'
    )
  })

  it('keeps every absolute path out of a discussion turn, a generic home included', () => {
    expect(findSensitiveText('It is in /home/node/app/config.json')).toContain('local_path')
  })
})
