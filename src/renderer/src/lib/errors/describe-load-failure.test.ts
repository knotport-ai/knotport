import { describe, expect, it } from 'vitest'
import { describeLoadFailure, type LoadFailureClass } from './describe-load-failure'
import type { Translate } from '@/i18n/use-translate'
import {
  createReadFailure,
  readStateFrom,
  reissueReadFailure
} from '@/lib/read-state/make-read-state'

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
      [{ status: 500, message: 'Internal Server Error' }, 'generic', 'Couldn’t load GitHub work'],
      [{ status: 502, message: 'Bad Gateway' }, 'generic', 'Couldn’t load GitHub work'],
      [{ status: 503, message: 'Service Unavailable' }, 'generic', 'Couldn’t load GitHub work'],
      [{ status: 504, message: 'Gateway Timeout' }, 'timeout', 'Couldn’t load GitHub work'],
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

  it('never advises checking the connection on 5xx server errors and keeps plain 403 as forbidden', () => {
    for (const status of [500, 502, 503, 505]) {
      const result = describeLoadFailure({ status, message: `HTTP ${status}` }, 'GitHub work', t)
      expect(result.failureClass).toBe('generic')
      expect(result.description).not.toMatch(/connection/i)
    }

    expect(
      describeLoadFailure({ status: 408, message: 'Request Timeout' }, 'GitHub work', t)
        .failureClass
    ).toBe('timeout')
    expect(
      describeLoadFailure({ status: 504, message: 'Gateway Timeout' }, 'GitHub work', t)
        .failureClass
    ).toBe('timeout')

    const plain403 = describeLoadFailure(
      { status: 403, message: 'API rate limit exceeded' },
      'GitHub work',
      t
    )
    expect(plain403.failureClass).toBe('forbidden')
  })

  it('never puts raw error text or token-like strings into title or description even if passed as an override', () => {
    const rawMsg = 'hub refused attach plan: sk-reviewfake0123456789abcdefXYZ'
    const result = describeLoadFailure(new Error(rawMsg), 'the attach plan', t, {
      title: rawMsg,
      genericDescription: rawMsg
    })
    expect(result.title).toBe('Couldn’t load the attach plan')
    expect(result.description).toBe('Nothing was lost; try again in a moment.')
    expect(result.title).not.toContain('sk-reviewfake')
    expect(result.description).not.toContain('sk-reviewfake')
    expect(result.description).not.toContain('hub refused')
    expect(result.details).not.toContain('sk-reviewfake0123456789abcdefXYZ')
  })

  it('maps ChatError.kind to curated copy without putting bare JSON into Details', () => {
    const unreachable = describeLoadFailure({ kind: 'unreachable' }, 'messages', t)
    expect(unreachable.failureClass).toBe('unreachable')
    expect(unreachable.description).toMatch(/connection/i)
    expect(unreachable.details).toBeNull()

    const rateLimited = describeLoadFailure(
      { kind: 'rate-limited', retryAfterSeconds: 30 },
      'messages',
      t
    )
    expect(rateLimited.failureClass).toBe('rate-limited')
    expect(rateLimited.description).toMatch(/too many requests/i)
    expect(rateLimited.details).toBeNull()

    const signedOut = describeLoadFailure({ kind: 'off' }, 'messages', t)
    expect(signedOut.failureClass).toBe('unauthenticated')
    expect(signedOut.kind).toBe('no-access')
    expect(signedOut.details).toBeNull()

    const notFound = describeLoadFailure({ kind: 'not-found' }, 'this group', t)
    expect(notFound.failureClass).toBe('not-found')
    expect(notFound.details).toBeNull()

    const refused = describeLoadFailure(
      { kind: 'refused', reason: 'peer-unavailable' },
      'this group',
      t
    )
    expect(refused.failureClass).toBe('forbidden')
    expect(refused.kind).toBe('no-access')
    expect(refused.details).toBe('refused: peer-unavailable')

    const refusedTooLarge = describeLoadFailure(
      { kind: 'refused', reason: 'too-large' },
      'this message',
      t
    )
    expect(refusedTooLarge.failureClass).toBe('too-large')
    expect(refusedTooLarge.kind).toBe('no-access')
    expect(refusedTooLarge.details).toBe('refused: too-large')
  })

  it('capitalises only sentence-initial translated nouns with the active locale and never alters caller titles or identifiers', () => {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test stub simulating Turkish noun-first templates
    const trT = ((key: string, _fallback: string, vars?: Record<string, unknown>) => {
      const thing = String(vars?.thing ?? '')
      if (key === 'emptyState.noAccess.forbidden') {
        return `${thing} için erişiminiz yok`
      }
      if (key === 'emptyState.noAccess.signIn') {
        return `${thing} görmek için oturum açın`
      }
      if (key === 'emptyState.noAccess.tooLarge') {
        return `${thing} burada gösterilemeyecek kadar büyük`
      }
      return `${thing} yüklenemedi`
    }) as Translate

    expect(describeLoadFailure({ status: 403 }, 'bu konuşma', trT, { locale: 'tr' }).title).toBe(
      'Bu konuşma için erişiminiz yok'
    )
    expect(describeLoadFailure({ status: 401 }, 'bu konuşma', trT, { locale: 'tr' }).title).toBe(
      'Bu konuşma görmek için oturum açın'
    )
    expect(describeLoadFailure({ status: 413 }, 'bu konuşma', trT, { locale: 'tr' }).title).toBe(
      'Bu konuşma burada gösterilemeyecek kadar büyük'
    )
    // Turkish dotted i must capitalise to İ, never ASCII I.
    expect(describeLoadFailure(new Error('boom'), 'iletişim', trT, { locale: 'tr' }).title).toBe(
      'İletişim yüklenemedi'
    )
    // Caller-supplied titles starting with identifiers (refs, hosts) must never be altered.
    expect(
      describeLoadFailure(new Error('boom'), 'origin/main', trT, {
        title: 'origin/main ile karşılaştırılamadı',
        preserveTitle: true,
        locale: 'tr'
      }).title
    ).toBe('origin/main ile karşılaştırılamadı')
    expect(
      describeLoadFailure(new Error('boom'), 'ports', t, {
        title: 'devbox のポートをスキャンできませんでした',
        preserveTitle: true,
        locale: 'ja'
      }).title
    ).toBe('devbox のポートをスキャンできませんでした')
  })

  it('capitalises sentence-initial nouns on too-large without capitalising mid-sentence nouns', () => {
    const itemTooLarge = describeLoadFailure(
      { status: 413, message: 'Payload too large' },
      'this conversation',
      t,
      { title: 'Couldn’t load conversation' }
    )
    expect(itemTooLarge.title).toBe('This conversation is too large to show')

    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test stub implementing Translate for non-English mid-sentence template
    const ruT = ((_key: string, _fallback: string, vars?: Record<string, unknown>) =>
      `Слишком большой размер, чтобы показать ${String(vars?.thing ?? '')}`) as Translate
    const midSentenceTooLarge = describeLoadFailure(
      { status: 413, message: 'Payload too large' },
      'эту беседу',
      ruT
    )
    expect(midSentenceTooLarge.title).toBe('Слишком большой размер, чтобы показать эту беседу')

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

describe('describeLoadFailure with the failure of a shared read', () => {
  const secret = 'sk-reviewfake0123456789abcdefXYZ'
  const causes: [LoadFailureClass, unknown][] = [
    ['unreachable', { code: 'ECONNRESET', message: 'read ECONNRESET' }],
    ['unreachable', { code: 'host_offline' }],
    ['unreachable', new Error('connect ECONNREFUSED 127.0.0.1:54013')],
    ['unreachable', { kind: 'unreachable' }],
    ['timeout', { code: 'ETIMEDOUT', message: 'Request timed out after 15000ms' }],
    ['timeout', { status: 504, message: 'Gateway Timeout' }],
    ['rate-limited', { status: 429, message: 'Too Many Requests' }],
    ['rate-limited', { kind: 'rate-limited', retryAfterSeconds: 30 }],
    ['unauthenticated', { status: 401, message: 'Bad credentials' }],
    ['unauthenticated', { kind: 'off' }],
    ['forbidden', { status: 403, message: `Authorization: Bearer ${secret}` }],
    ['forbidden', { kind: 'refused', reason: 'peer-unavailable' }],
    ['not-found', { code: 'ENOENT', message: 'no such file or directory, open /tmp/x.jsonl' }],
    ['not-found', { code: 'webhook_not_found' }],
    ['too-large', { status: 413, message: 'Payload too large' }],
    ['too-large', { kind: 'refused', reason: 'too-large' }],
    ['generic', { status: 500, message: 'Internal Server Error' }],
    ['generic', { code: 'ENOENT', syscall: 'spawn gh', message: 'spawn gh ENOENT' }],
    ['generic', new Error(`hub refused attach plan: ${secret}`)],
    ['generic', 'the computer answered with something else'],
    ['generic', null],
    ['generic', undefined]
  ]
  const overrides = {
    title: 'Couldn’t send message',
    preserveTitle: true,
    genericDescription: 'The message is still here.',
    tooLargeDescription: 'This message is too large to send.'
  }

  it.each(causes)('says for a failed read what it says for its %s cause: %o', (kind, cause) => {
    const failure = createReadFailure(cause, () => {})
    const askedAgain = readStateFrom({ answer: null, failure, refreshing: true })
    const shown = [
      failure,
      askedAgain.status === 'failed' ? askedAgain.failure : null,
      reissueReadFailure(failure, () => {})
    ]
    expect(describeLoadFailure(cause, 'messages', t).failureClass).toBe(kind)
    for (const one of shown) {
      expect(describeLoadFailure(one, 'messages', t)).toEqual(
        describeLoadFailure(cause, 'messages', t)
      )
      expect(describeLoadFailure(one, 'messages', t, overrides)).toEqual(
        describeLoadFailure(cause, 'messages', t, overrides)
      )
    }
  })

  it('keeps the error’s text out of the title and the sentence when a caller passes it as one', () => {
    const text = `hub refused attach plan: ${secret}`
    const failure = createReadFailure(new Error(text), () => {})
    const words = describeLoadFailure(failure, 'the attach plan', t, {
      title: text,
      genericDescription: text
    })
    expect(words.title).toBe('Couldn’t load the attach plan')
    expect(words.description).toBe('Nothing was lost; try again in a moment.')
    expect(words.details).toContain('hub refused attach plan')
    expect(words.details).not.toContain(secret)
  })

  it.each(causes)('gives a copied failure the general words, whatever its %s cause', (_, cause) => {
    const failure = createReadFailure(cause, () => {})
    const copies = [
      { ...failure },
      Object.assign({}, failure),
      Object.assign(Object.create(Object.getPrototypeOf(failure)), failure),
      Object.create(failure)
    ]
    for (const copy of copies) {
      const words = describeLoadFailure(copy, 'messages', t)
      expect(words).toMatchObject({
        failureClass: 'generic',
        kind: 'failed',
        title: 'Couldn’t load messages',
        description: 'Nothing was lost; try again in a moment.'
      })
      // Nothing of the cause: at most the copy's own number and whether it was being asked again.
      expect(words.details ?? '').toMatch(/^(?:\{"id":\d+,"retrying":false\})?$/)
    }
  })
})
