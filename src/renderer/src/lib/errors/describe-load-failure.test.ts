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
  it('classifies all seven failure classes without leaking raw error strings into title or description', () => {
    const cases: [unknown, LoadFailureClass, string][] = [
      [new Error('ECONNRESET: read ECONNRESET'), 'unreachable', 'Couldn’t load GitHub work'],
      [new Error('Request timed out after 15000ms (ETIMEDOUT)'), 'timeout', 'Couldn’t load GitHub work'],
      [{ status: 401, message: 'Bad credentials' }, 'unauthenticated', 'Sign in to see GitHub work'],
      [{ status: 403, message: 'Forbidden by token scope' }, 'forbidden', 'You don’t have access to GitHub work'],
      [new Error('ENOENT: no such file or directory, open /tmp/x.jsonl'), 'not-found', 'Couldn’t load GitHub work'],
      [{ status: 413, message: 'Payload too large' }, 'too-large', 'GitHub work is too large to show'],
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

  it('respects title and genericDescription overrides while preserving details', () => {
    const result = describeLoadFailure(
      new Error('Unexpected internal error'),
      'this pull request',
      t,
      {
        title: 'Couldn’t load this pull request',
        genericDescription: 'Nothing was lost.'
      }
    )
    expect(result.title).toBe('Couldn’t load this pull request')
    expect(result.description).toBe('Nothing was lost.')
    expect(result.details).toBe('Unexpected internal error')
  })
})
