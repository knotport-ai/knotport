// @vitest-environment happy-dom
// Everything that can happen to a cached read, two steps at a time from each start, for one screen or
// two at the same scope. `read` is held to a model of what is known, and the separate fields to a model
// of how they have always behaved. DIVERGENCES says which fields may differ from `read`, and why.
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { readFailureCause, type ReadFailure } from '../lib/read-state/make-read-state'
import { createAsyncCache, useCachedAsync } from './use-cached-async'

afterEach(cleanup)

const MARKER = 'ECONNREFUSED 10.0.0.7:4317'

type Result = ReturnType<typeof useCachedAsync<string>>
type Props = { host: string; revision: number; enabled: boolean; available: boolean }
type Asker = 'visit' | 'refresh' | 'recheck' | 'retry'

type Call = PromiseWithResolvers<string> & { host: string }

/** What a host has said so far, and the request still out to it. */
type Known = {
  value: string | null
  /** What the newest request failed with. */
  failure: { cause: unknown; revision: number } | null
  /** The field of that name, which a quiet recheck leaves alone. */
  error: unknown
  out: {
    call: Call
    quiet: boolean
    revision: number
    /** Someone who still shows the host waits for it. */
    awaited: 'asked' | 'overtook' | 'joined' | null
    /** The field of that name. */
    refreshing: boolean
    /** Every screen that could wait for it has gone. */
    left: boolean
  } | null
}

const NOTHING = {
  data: undefined,
  loaded: false,
  error: null,
  failing: false,
  loading: false,
  refreshing: false
}

type Fields = { [Name in keyof typeof NOTHING]: unknown }
type FieldName = keyof Fields

/** Until there is an answer or a failure, `read` doesn't tell whether someone asked. */
const tells = ({ value, failure }: Known): boolean => value !== null || failure !== null

const DIVERGENCES: {
  name: string
  why: string
  when: (known: Known) => boolean
  /** The only fields it explains, for what is known. */
  fields: (known: Known) => FieldName[]
}[] = [
  {
    name: 'refused with null',
    why: '`error` is null both for no failure and for a refusal without a reason',
    when: ({ failure, error }) => failure !== null && failure.cause === null && error === null,
    fields: ({ value }) => (value === null ? ['failing', 'loading'] : ['failing'])
  },
  {
    name: 'quiet recheck refused',
    why: '`error` leaves it to the caller; the value on show is still not the newest',
    when: ({ failure, error }) => failure !== null && failure.cause !== error,
    fields: ({ error }) => (error === null ? ['error', 'failing'] : ['error'])
  },
  {
    name: 'silent load overtook a refresh',
    why: '`refreshing` describes only the newest load; someone still waits for the answer',
    when: (known) => tells(known) && known.out?.awaited === 'overtook' && !known.out.refreshing,
    fields: () => ['refreshing']
  },
  {
    name: 'retry joined a silent load',
    why: '`refreshing` describes how the load began, and the retry starts no second one',
    when: (known) => tells(known) && known.out?.awaited === 'joined' && !known.out.refreshing,
    fields: () => ['refreshing']
  },
  {
    name: 'refresh left over from an ended visit',
    why: '`refreshing` still shows it when the next visit opens, which has asked for nothing itself',
    when: (known) => tells(known) && known.out !== null && known.out.left && known.out.refreshing,
    fields: () => ['refreshing']
  }
]

function shownFailure({ read }: Result): ReadFailure | null {
  return read?.status === 'failed' ? read.failure : read?.status === 'ready' ? read.stale : null
}

const fieldsOf = ({ data, loaded, error, loading, refreshing }: Result): Fields => ({
  data,
  loaded,
  error,
  failing: error !== null,
  loading,
  refreshing
})

/** The separate fields as `read` alone would have them. */
function fieldsToldBy(result: Result): Fields {
  const { read } = result
  const failure = shownFailure(result)
  const failed = { error: failure && readFailureCause(failure), failing: failure !== null }
  switch (read?.status) {
    case 'loading':
      // Nothing is known, so `read` doesn't tell whether someone asked.
      return { ...NOTHING, loading: true, refreshing: result.refreshing }
    case 'failed':
      return { ...NOTHING, ...failed, refreshing: read.failure.retrying }
    case 'ready':
      return {
        ...NOTHING,
        ...failed,
        data: read.value,
        loaded: true,
        refreshing: read.refreshing
      }
    case 'away':
    case undefined:
      return NOTHING
  }
}

const FIELD_NAMES: FieldName[] = ['data', 'loaded', 'error', 'failing', 'loading', 'refreshing']

/** The fields in which the two differ. */
function differing(result: Result): FieldName[] {
  const [fields, told] = [fieldsOf(result), fieldsToldBy(result)]
  return FIELD_NAMES.filter((name) => !Object.is(fields[name], told[name]))
}

/** A screen showing one host at a time. `fading` is what explained a difference before its revision
 *  changed, which the render that brings the new one still shows. */
type Screen = {
  props: Props
  fading: FieldName[]
  view: { result: { current: Result }; rerender: (props: Props) => void; unmount: () => void }
}

/** One screen, and at times another at the same scope, beside the two models. */
function openWalk(seen: { answers: Set<string>; divergences: Set<string> }) {
  const cache = createAsyncCache<string>()
  const calls: Call[] = []
  const hosts = new Map<string, Known>()
  let asker: Asker = 'visit'
  let throwsNext = false
  const knownOf = (host: string): Known => {
    const known = hosts.get(host) ?? { value: null, failure: null, error: null, out: null }
    hosts.set(host, known)
    return known
  }
  const isOn = ({ enabled, available }: Props): boolean => enabled && available

  const settle = (call: Call, outcome: { value: string } | { cause: unknown }): void => {
    const at = knownOf(call.host)
    if (at.out?.call !== call) {
      return
    }
    const { quiet, revision } = at.out
    at.out = null
    if ('value' in outcome) {
      Object.assign(at, { value: outcome.value, failure: null, error: null })
    } else {
      at.failure = { cause: outcome.cause, revision }
      at.error = quiet && at.value !== null ? at.error : outcome.cause
    }
  }
  const answer = (call: Call | undefined, value: string): void => {
    if (call) {
      settle(call, { value })
      call.resolve(value)
    }
  }
  const refuse = (call: Call | undefined, cause: unknown): void => {
    if (call) {
      settle(call, { cause })
      call.reject(cause)
    }
  }
  const ask = ({ host, revision }: Props): Promise<string> => {
    const call = { ...Promise.withResolvers<string>(), host }
    calls.push(call)
    const at = knownOf(host)
    const asked = asker === 'refresh' || asker === 'retry'
    const overtook = at.out !== null && at.out.awaited !== null
    at.out = {
      call,
      revision,
      quiet: asker === 'recheck',
      awaited: asked ? 'asked' : overtook ? 'overtook' : null,
      refreshing: asked,
      left: false
    }
    if (throwsNext) {
      throwsNext = false
      const cause = new Error(MARKER)
      settle(call, { cause })
      // The cache never gets the promise, so a later step that refuses it goes unheard.
      call.promise.catch(() => {})
      throw cause
    }
    return call.promise
  }

  const applying = ({ props }: Pick<Screen, 'props'>): typeof DIVERGENCES =>
    isOn(props) ? DIVERGENCES.filter(({ when }) => when(knownOf(props.host))) : []
  const explained = (screen: Pick<Screen, 'props'>): FieldName[] =>
    applying(screen).flatMap(({ fields }) => fields(knownOf(screen.props.host)))

  const visit = (screen: Omit<Screen, 'view'>): Screen['view'] =>
    renderHook(
      (shown: Props) => {
        const { host, ...options } = shown
        const result = useCachedAsync(cache, { host }, () => ask(shown), options)
        seen.answers.add(answerName(result))
        // In every render, also those between a change and its effects.
        const differ = differing(result)
        const allowed = [...explained(screen), ...screen.fading]
        const unexplained = differ.filter((name) => !allowed.includes(name))
        if (unexplained.length > 0) {
          throw new Error(`\`read\` and ${unexplained.join()} differ: ${JSON.stringify(result)}`)
        }
        for (const { name, fields } of applying(screen)) {
          if (fields(knownOf(screen.props.host)).some((field) => differ.includes(field))) {
            seen.divergences.add(name)
          }
        }
        return result
      },
      { initialProps: screen.props }
    )
  const openScreen = (props: Props): Screen => {
    const screen = { props, fading: [] }
    return Object.assign(screen, { view: visit(screen) })
  }
  const first = openScreen({ host: 'local', revision: 0, enabled: true, available: true })
  let second: Screen | null = null
  const screens = (): Screen[] => (second ? [first, second] : [first])
  const othersOn = (screen: Screen, host: string): boolean =>
    screens().some((other) => other !== screen && isOn(other.props) && other.props.host === host)

  /** A screen stops showing what it did, and with it the wait of everyone if it was the last. */
  const leave = (screen: Screen): void => {
    const { host } = screen.props
    const { out } = knownOf(host)
    if (out && isOn(screen.props) && !othersOn(screen, host)) {
      Object.assign(out, { awaited: null, left: true })
    }
  }
  const change = (screen: Screen, next: Partial<Props>): void => {
    leave(screen)
    screen.props = { ...screen.props, ...next }
    const { host, enabled, available } = screen.props
    if (!enabled || (!available && !othersOn(screen, host))) {
      knownOf(host).out = null
    }
    screen.view.rerender(screen.props)
  }
  const nextRevision = (screen: Screen): void => {
    screen.fading = explained(screen)
    change(screen, { revision: screen.props.revision + 1 })
  }
  const press = (screen: Screen): void => {
    asker = 'retry'
    const failure = isOn(screen.props) ? knownOf(screen.props.host).failure : null
    const { out } = knownOf(screen.props.host)
    const isOwned =
      failure !== null &&
      screens().some(
        ({ props }) =>
          isOn(props) && props.host === screen.props.host && props.revision === failure.revision
      )
    // A load for another revision than the one that failed is not waited for either.
    if (isOwned && out?.revision === failure.revision) {
      out.awaited ??= 'joined'
    }
    const before = calls.length
    shownFailure(screen.view.result.current)?.retry()
    expect(calls.length - before).toBe(isOwned && !out ? 1 : 0)
  }

  const steps: Record<string, () => void> = {
    'newest answers': () => answer(calls.at(-1), `answer ${calls.length}`),
    'newest fails': () => refuse(calls.at(-1), new Error(MARKER)),
    'newest fails with null': () => refuse(calls.at(-1), null),
    'next throws at once': () => {
      throwsNext = true
    },
    'oldest answers': () => answer(calls[0], 'answer 0'),
    'oldest fails': () => refuse(calls[0], new Error(MARKER)),
    refresh: () => {
      asker = 'refresh'
      void first.view.result.current.refresh()
    },
    recheck: () => {
      asker = 'recheck'
      void first.view.result.current.recheck().catch(() => {})
    },
    retry: () => press(first),
    update: () => {
      hosts.set(first.props.host, {
        value: 'written here',
        failure: null,
        error: null,
        out: null
      })
      first.view.result.current.update('written here')
    },
    'other host': () => change(first, { host: first.props.host === 'local' ? 'server' : 'local' }),
    'new revision': () => nextRevision(first),
    'on or off': () => change(first, { enabled: !first.props.enabled }),
    'reachable or not': () => change(first, { available: !first.props.available }),
    'leave and return': () => {
      leave(first)
      first.view.unmount()
      first.view = visit(first)
    },
    'second opens or closes': () => {
      if (second) {
        leave(second)
        second.view.unmount()
        second = null
      } else {
        second = openScreen(first.props)
      }
    },
    'second: new revision': () => second && nextRevision(second),
    'second: reachable or not': () =>
      second && change(second, { available: !second.props.available }),
    'second: retry': () => second && press(second)
  }

  const expectBoth = (screen: Screen): void => {
    const { value, failure, error, out } = knownOf(screen.props.host)
    const result = screen.view.result.current
    const { read } = result
    expect(JSON.stringify(read)).not.toContain(MARKER)
    if (!isOn(screen.props)) {
      expect(read?.status ?? null).toBe(screen.props.enabled ? 'away' : null)
      expect(fieldsOf(result)).toEqual(NOTHING)
      return
    }
    const awaited = Boolean(out?.awaited)
    const loaded = value !== null
    expect(read?.status).toBe(loaded ? 'ready' : failure ? 'failed' : 'loading')
    if (read?.status === 'ready') {
      expect(read).toMatchObject({ value, refreshing: awaited })
    }
    const shown = shownFailure(result)
    expect(shown !== null).toBe(failure !== null)
    if (shown) {
      expect(readFailureCause(shown)).toBe(failure?.cause)
      expect(shown.retrying).toBe(awaited)
    }
    expect(fieldsOf(result)).toEqual({
      data: value ?? undefined,
      loaded,
      error,
      failing: error !== null,
      loading: !loaded && error === null,
      refreshing: out?.refreshing ?? false
    })
    expect(new Set(differing(result))).toEqual(new Set(explained(screen)))
  }

  return {
    steps,
    step: async (name: string): Promise<void> => {
      asker = 'visit'
      await act(async () => steps[name]())
      for (const screen of screens()) {
        screen.fading = []
        expectBoth(screen)
      }
    },
    close: () => screens().forEach(({ view }) => view.unmount())
  }
}

function answerName({ read }: Result): string {
  if (!read) {
    return 'off'
  }
  return [
    read.status,
    read.status === 'ready' && read.stale && 'stale',
    read.status === 'ready' && read.refreshing && 'refreshing',
    read.status === 'failed' && read.failure.retrying && 'retrying'
  ]
    .filter(Boolean)
    .join(', ')
}

const STARTS: string[][] = [
  [],
  ['newest fails'],
  ['newest answers'],
  ['newest answers', 'refresh', 'newest fails'],
  ['newest answers', 'refresh'],
  ['next throws at once', 'refresh'],
  ['second opens or closes', 'newest fails'],
  ['newest answers', 'second opens or closes', 'second: new revision'],
  ['newest answers', 'second opens or closes', 'second: new revision', 'newest fails']
]

it('tells what is known after any two steps, and differs from the fields only where named', async () => {
  const seen = { answers: new Set<string>(), divergences: new Set<string>() }
  const probe = openWalk(seen)
  const names = Object.keys(probe.steps)
  probe.close()
  for (const start of STARTS) {
    for (const first of names) {
      for (const second of names) {
        const path = [...start, first, second]
        const walk = openWalk(seen)
        try {
          for (const name of path) {
            await walk.step(name)
          }
        } catch (cause) {
          throw new Error(`Wrong after: ${path.join(', ')}`, { cause })
        }
        walk.close()
      }
    }
  }
  expect([...seen.answers].sort()).toEqual([
    'away',
    'failed',
    'failed, retrying',
    'loading',
    'off',
    'ready',
    'ready, refreshing',
    'ready, stale',
    'ready, stale, refreshing'
  ])
  expect([...seen.divergences].sort()).toEqual(DIVERGENCES.map(({ name }) => name).sort())
})
