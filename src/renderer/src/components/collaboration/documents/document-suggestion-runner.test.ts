// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Translate } from '@/i18n/use-translate'
import type { CollaborationApi } from '../../../../../preload/api/collaboration/collaboration-bridge'
import {
  buildRefineInstruction,
  formatSelectionScope,
  INSTRUCTION_MAX,
  resolveBotSelection,
  useDocumentSuggestionRunner,
  type PendingSuggestion
} from './document-suggestion-runner'
import { rememberSuggestionBot } from './document-suggestion-bots'

const BOT = { botId: 'bot-spec', name: 'Spec Editor', bot: null }
const SELECTION = {
  anchor: { start: 'AA', end: 'AB' },
  text: 'We will ship it soon.'
}
const TARGET_A = { spaceId: 'space-1', documentId: 'doc-a' }
const TARGET_B = { spaceId: 'space-1', documentId: 'doc-b' }

afterEach(cleanup)

describe('document-suggestion-runner helpers', () => {
  it('formats true scope with character count and no line numbers', () => {
    const t: Translate = (_key, fallback, params) => {
      const template = typeof fallback === 'string' ? fallback : ''
      const vars = typeof fallback === 'object' ? fallback : params
      return template.replace(/\{\{(\w+)\}\}/g, (_match, name: string) =>
        String(vars?.[name] ?? '')
      )
    }
    const scope = formatSelectionScope(SELECTION, t)
    expect(scope).toBe('21 chars · Selection only')
    expect(scope).not.toMatch(/Line/i)
  })

  it('bounds combined refine instruction to INSTRUCTION_MAX characters', () => {
    expect(buildRefineInstruction('Tighten wording', 'Keep Friday')).toBe(
      'Tighten wording\nFollow-up: Keep Friday'
    )
    const longPrev = 'a'.repeat(480)
    const followUp = 'Make it one sentence.'
    const result = buildRefineInstruction(longPrev, followUp)
    expect(result).toBe(followUp)
    expect(result.length).toBeLessThanOrEqual(INSTRUCTION_MAX)
  })
})

describe('resolveBotSelection deterministic derivation', () => {
  const DEFAULT_AGENT = { botId: null, name: 'My default agent', bot: null }
  const SPEC = { botId: 'bot-spec', name: 'Spec Editor', bot: null }
  const COPY = { botId: 'bot-copy', name: 'Copy Reviewer', bot: null }

  it('keeps not-yet-chosen distinct from deliberately choosing My default agent across async loading', () => {
    localStorage.clear()
    // Before Group/Bots hydrate, only My default agent is present.
    expect(
      resolveBotSelection({
        account: 'acct-1',
        spaceId: 'space-1',
        bots: [DEFAULT_AGENT],
        explicitChoice: null
      })
    ).toEqual({ activeBot: DEFAULT_AGENT, revokedBotName: undefined })

    // Once Group Bots hydrate, not-yet-chosen upgrades cleanly to Spec Editor.
    expect(
      resolveBotSelection({
        account: 'acct-1',
        spaceId: 'space-1',
        bots: [SPEC, COPY, DEFAULT_AGENT],
        explicitChoice: null
      })
    ).toEqual({ activeBot: SPEC, revokedBotName: undefined })

    // Deliberately choosing My default agent (botId: null) stays on My default agent across refreshes.
    expect(
      resolveBotSelection({
        account: 'acct-1',
        spaceId: 'space-1',
        bots: [SPEC, COPY, DEFAULT_AGENT],
        explicitChoice: { account: 'acct-1', spaceId: 'space-1', bot: DEFAULT_AGENT }
      })
    ).toEqual({ activeBot: DEFAULT_AGENT, revokedBotName: undefined })
  })

  it('preserves remembered preference during loading and respects manual specific choice across refreshes', () => {
    localStorage.clear()
    rememberSuggestionBot('space-1', 'bot-copy')
    // Intermediate loading state shows My default agent without overwriting localStorage.
    expect(
      resolveBotSelection({
        account: 'acct-1',
        spaceId: 'space-1',
        bots: [DEFAULT_AGENT],
        explicitChoice: null
      })
    ).toEqual({ activeBot: DEFAULT_AGENT, revokedBotName: undefined })
    // After hydration, remembered preference Copy Reviewer resolves cleanly.
    expect(
      resolveBotSelection({
        account: 'acct-1',
        spaceId: 'space-1',
        bots: [SPEC, COPY, DEFAULT_AGENT],
        explicitChoice: null
      })
    ).toEqual({ activeBot: COPY, revokedBotName: undefined })

    // Manual specific choice survives catalog refreshes and resets on account or group switch.
    const explicitSpec = { account: 'acct-1', spaceId: 'space-1', bot: SPEC }
    expect(
      resolveBotSelection({
        account: 'acct-1',
        spaceId: 'space-1',
        bots: [COPY, SPEC, DEFAULT_AGENT],
        explicitChoice: explicitSpec
      })
    ).toEqual({ activeBot: SPEC, revokedBotName: undefined })
    expect(
      resolveBotSelection({
        account: 'acct-2',
        spaceId: 'space-1',
        bots: [SPEC, COPY, DEFAULT_AGENT],
        explicitChoice: explicitSpec
      })
    ).toEqual({ activeBot: COPY, revokedBotName: undefined })
    expect(
      resolveBotSelection({
        account: 'acct-1',
        spaceId: 'space-2',
        bots: [SPEC, COPY, DEFAULT_AGENT],
        explicitChoice: explicitSpec
      })
    ).toEqual({ activeBot: SPEC, revokedBotName: undefined })
  })

  it('never silently redirects a revoked explicit choice and handles genuine no-Bot catalogs', () => {
    localStorage.clear()
    expect(
      resolveBotSelection({
        account: 'acct-1',
        spaceId: 'space-1',
        bots: [SPEC, DEFAULT_AGENT],
        explicitChoice: { account: 'acct-1', spaceId: 'space-1', bot: COPY }
      })
    ).toEqual({ activeBot: undefined, revokedBotName: 'Copy Reviewer' })

    expect(
      resolveBotSelection({
        account: 'acct-1',
        spaceId: 'space-1',
        bots: [],
        explicitChoice: null
      })
    ).toEqual({ activeBot: undefined, revokedBotName: undefined })
  })
})

describe('useDocumentSuggestionRunner safety guards', () => {
  it('ignores a delayed first response after cancel and a second request starts', async () => {
    let resolveFirst!: (value: { ok: true; value: { text: string } }) => void
    let resolveSecond!: (value: { ok: true; value: { text: string } }) => void
    const suggest = vi
      .fn()
      .mockImplementationOnce(() => new Promise((resolve) => (resolveFirst = resolve)))
      .mockImplementationOnce(() => new Promise((resolve) => (resolveSecond = resolve)))
    const cancelSuggestion = vi.fn(async () => ({ ok: true as const, value: undefined }))
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: runner only invokes suggest and cancelSuggestion on CollaborationApi['documents'].
    const api = { suggest, cancelSuggestion } as unknown as CollaborationApi['documents']

    const { result } = renderHook(() =>
      useDocumentSuggestionRunner({
        api,
        account: 'acct-1',
        target: TARGET_A,
        verifyBeforeSend: () => 'ok'
      })
    )

    const onFirst = vi.fn()
    const onSecond = vi.fn()

    let p1!: Promise<void>
    act(() => {
      p1 = result.current.run(BOT, SELECTION, 'First ask', 'First ask', onFirst)
    })
    act(() => {
      result.current.cancel()
    })
    let p2!: Promise<void>
    act(() => {
      p2 = result.current.run(BOT, SELECTION, 'Second ask', 'Second ask', onSecond)
    })

    // First response arrives late while second is active — must be ignored!
    await act(async () => {
      resolveFirst({ ok: true, value: { text: 'Stale first draft' } })
      await p1
    })
    expect(onFirst).not.toHaveBeenCalled()
    expect(result.current.drafting).toBe(true)

    await act(async () => {
      resolveSecond({ ok: true, value: { text: 'Fresh second draft' } })
      await p2
    })
    expect(onSecond).toHaveBeenCalledWith(
      expect.objectContaining({ replacement: 'Fresh second draft' })
    )
    expect(result.current.drafting).toBe(false)
  })

  it('drops delayed responses after document switch or permission revocation', async () => {
    let resolveReq!: (value: { ok: true; value: { text: string } }) => void
    const suggest = vi.fn(() => new Promise((resolve) => (resolveReq = resolve)))
    const cancelSuggestion = vi.fn(async () => ({ ok: true as const, value: undefined }))
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: runner only invokes suggest and cancelSuggestion on CollaborationApi['documents'].
    const api = { suggest, cancelSuggestion } as unknown as CollaborationApi['documents']

    let status: 'ok' | 'stale' | 'unavailable' = 'ok'
    const { result, rerender } = renderHook(
      ({ target }) =>
        useDocumentSuggestionRunner({
          api,
          account: 'acct-1',
          target,
          verifyBeforeSend: () => status
        }),
      { initialProps: { target: TARGET_A } }
    )

    const onDone = vi.fn<(next: PendingSuggestion) => void>()
    let pending!: Promise<void>
    act(() => {
      pending = result.current.run(BOT, SELECTION, 'Shorten', 'Shorten', onDone)
    })

    // Switch to another document before response arrives.
    rerender({ target: TARGET_B })
    expect(cancelSuggestion).toHaveBeenCalledTimes(1)

    await act(async () => {
      resolveReq({ ok: true, value: { text: 'Wrong doc response' } })
      await pending
    })
    expect(onDone).not.toHaveBeenCalled()

    // Permission revocation while request is in flight on TARGET_B.
    let resolveRevoked!: (value: { ok: true; value: { text: string } }) => void
    suggest.mockImplementationOnce(() => new Promise((resolve) => (resolveRevoked = resolve)))
    let pendingRevoked!: Promise<void>
    act(() => {
      pendingRevoked = result.current.run(BOT, SELECTION, 'Shorten', 'Shorten', onDone)
    })
    status = 'unavailable'
    await act(async () => {
      resolveRevoked({ ok: true, value: { text: 'Revoked response' } })
      await pendingRevoked
    })
    expect(onDone).not.toHaveBeenCalled()
  })
})
