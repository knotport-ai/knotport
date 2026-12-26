import { describe, expect, it } from 'vitest'
import { describeLoadFailure, type LoadFailureClass } from './describe-load-failure'
import type { Translate } from '@/i18n/use-translate'

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test stub implementing the Translate signature used by describeLoadFailure
const t = ((_key: string, fallback: string, vars?: Record<string, unknown>) => {
  if (!vars) {
    return fallback
  }
  return Object.entries(vars).reduce(
    (acc, [k, v]) => acc.replaceAll(`{{${k}}}`, String(v)),
    fallback
  )
}) as Translate

describe('describeLoadFailure', () => {
  it('classifies structured codes and status codes without leaking raw text into title or description', () => {
    const cases: [unknown, LoadFailureClass, string][] = [
      [
        { code: 'ECONNRESET', message: 'read ECONNRESET' },
        'unreachable',
        'Couldn’t load GitHub work'
      ],
      [
        { code: 'ETIMEDOUT', message: 'Request timed out after 15000ms' },
        'timeout',
        'Couldn’t load GitHub work'
      ],
      [
        { status: 401, message: 'Bad credentials' },
        'unauthenticated',
        'Sign in to see GitHub work'
      ],
      [
        { status: 403, message: 'Forbidden by token scope' },
        'forbidden',
        'You don’t have access to GitHub work'
      ],
      [
        { code: 'ENOENT', message: 'no such file or directory, open /tmp/x.jsonl' },
        'not-found',
        'Couldn’t load GitHub work'
      ],
      [
        { status: 413, message: 'Payload too large' },
        'too-large',
        'GitHub work is too large to show'
      ],
      [{ status: 429, message: 'Too Many Requests' }, 'rate-limited', 'Couldn’t load GitHub work'],
      [{ status: 503, message: 'Service Unavailable' }, 'unreachable', 'Couldn’t load GitHub work'],
      [new Error('Unexpected JSON token at position 4'), 'generic', 'Couldn’t load GitHub work']
    ]

    for (const [error, expectedClass, expectedTitle] of cases) {
      const result = describeLoadFailure(error, 'GitHub work', t)
      expect(result.failureClass).toBe(expectedClass)
      expect(result.title).toBe(expectedTitle)
      expect(result.description).not.toContain('ECONNRESET')
      expect(result.description).not.toContain('ENOENT')
      expect(result.description).not.toContain('Bad credentials')
      expect(result.details).toBeTruthy()
    }
  })

  it('classifies collaboration, private-mode, and webhook structured codes without blaming the connection for rate limits', () => {
    expect(describeLoadFailure({ code: 'NOT_SIGNED_IN' }, 'comments', t).failureClass).toBe(
      'unauthenticated'
    )
    expect(describeLoadFailure({ code: 'EXPIRED' }, 'comments', t).failureClass).toBe('not-found')
    expect(describeLoadFailure({ code: 'UNAVAILABLE' }, 'comments', t).failureClass).toBe(
      'unreachable'
    )
    const rateLimited = describeLoadFailure({ code: 'RATE_LIMITED' }, 'comments', t)
    expect(rateLimited.failureClass).toBe('rate-limited')
    expect(rateLimited.description).not.toMatch(/connection/i)
    expect(
      describeLoadFailure(
        { code: 'RUNTIME_UNAVAILABLE', message: 'Knotport runtime is unavailable.' },
        'message',
        t
      ).failureClass
    ).toBe('unreachable')
    expect(describeLoadFailure({ code: 'webhook_not_found' }, 'recent calls', t).failureClass).toBe(
      'not-found'
    )
    expect(describeLoadFailure({ code: 'host_offline' }, 'recent calls', t).failureClass).toBe(
      'unreachable'
    )
  })

  it('does not classify missing CLI spawns (spawn ENOENT) as moved or removed', () => {
    const structuredSpawn = describeLoadFailure(
      { code: 'ENOENT', syscall: 'spawn gh', message: 'spawn gh ENOENT' },
      'GitHub work',
      t
    )
    expect(structuredSpawn.failureClass).toBe('generic')
    expect(structuredSpawn.description).not.toMatch(/moved or removed/i)

    const textSpawn = describeLoadFailure(new Error('spawn gh ENOENT'), 'GitHub work', t)
    expect(textSpawn.failureClass).toBe('generic')
    expect(textSpawn.description).not.toMatch(/moved or removed/i)
  })

  it('does not misclassify real-shaped errors on bare digits or loose keywords', () => {
    expect(
      describeLoadFailure(new Error('connect ECONNREFUSED 127.0.0.1:54013'), 'GitHub work', t)
        .failureClass
    ).toBe('unreachable')
    expect(
      describeLoadFailure(
        new Error('listen EADDRINUSE: address already in use :::4040'),
        'Knotport',
        t
      ).failureClass
    ).toBe('generic')
    expect(
      describeLoadFailure(
        new Error('GraphQL: API rate limit exceeded for user ID 4031234'),
        'GitHub work',
        t
      ).failureClass
    ).toBe('generic')
    expect(
      describeLoadFailure(new Error('Could not resolve host: github.com'), 'GitHub work', t)
        .failureClass
    ).toBe('unreachable')
    expect(
      describeLoadFailure(new Error('Node.js 24 or newer was not found.'), 'Knotport', t)
        .failureClass
    ).toBe('generic')
    expect(
      describeLoadFailure(new Error('The operation was aborted.'), 'GitHub work', t).failureClass
    ).toBe('generic')
    expect(
      describeLoadFailure(new Error('Please design in the workspace first.'), 'GitHub work', t)
        .failureClass
    ).toBe('generic')
    expect(
      describeLoadFailure(new Error('Remote Knotport runtime is not connected.'), 'GitHub work', t)
        .failureClass
    ).toBe('unreachable')
  })

  it('capitalises sentence-initial nouns on too-large, preserves caller titles for send/connect/start, and redacts secrets', () => {
    const itemTooLarge = describeLoadFailure(
      { status: 413, message: 'Payload too large' },
      'this item',
      t,
      { title: 'Couldn’t load this item' }
    )
    expect(itemTooLarge.title).toBe('This item is too large to show')

    const sendUnauth = describeLoadFailure({ status: 401, message: 'Unauthorized' }, 'message', t, {
      title: 'Couldn’t send message',
      preserveTitle: true
    })
    expect(sendUnauth.kind).toBe('no-access')
    expect(sendUnauth.title).toBe('Couldn’t send message')

    const sendTooLarge = describeLoadFailure({ status: 413, message: 'Too large' }, 'message', t, {
      title: 'Couldn’t send message',
      preserveTitle: true,
      tooLargeDescription: 'This message is too large to send.'
    })
    expect(sendTooLarge.title).toBe('Couldn’t send message')
    expect(sendTooLarge.description).toBe('This message is too large to send.')

    const forbidden = describeLoadFailure(
      { status: 403, message: 'Authorization: Bearer ghp_1234567890abcdef1234567890abcdef1234' },
      'this pull request',
      t,
      { title: 'Couldn’t load this pull request' }
    )
    expect(forbidden.kind).toBe('no-access')
    expect(forbidden.title).toBe('You don’t have access to this pull request')
    expect(forbidden.details).not.toContain('ghp_1234567890abcdef1234567890abcdef1234')
  })
})
