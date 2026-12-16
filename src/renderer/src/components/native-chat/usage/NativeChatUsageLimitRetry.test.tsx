// @vitest-environment happy-dom
import { useMemo } from 'react'
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { agentSessionFailureWords } from '../../../../../shared/agent-session/failures/agent-session-failure-words'
import type { AgentJournalRenderItem } from '../../../../../shared/agent-session/journal/agent-session-journal-types'
import { NativeChatKnotportStopContext } from '../messages/notices/native-chat-knotport-stop-context'
import type { NativeChatStructuredComposerTransport } from '../composer/submit/native-chat-structured-composer-transport'
import { NativeChatUsageLimitRetry } from './NativeChatUsageLimitRetry'
import { latestUsageLimitRetry } from './native-chat-usage-limit-retry'
import { useUsageLimitRetry } from './use-usage-limit-retry'

const reading = (provider: string, usedPercent: number) => ({
  provider,
  status: 'ok',
  session: { usedPercent, resetsAt: null }
})
const state = {
  rateLimits: {
    claude: reading('claude', 100),
    codex: reading('codex', 46),
    antigravity: reading('antigravity', 70)
  },
  openSettingsTarget: vi.fn(),
  openSettingsPage: vi.fn()
}
vi.mock('@/store/index', () => ({
  useAppStore: Object.assign((select: (value: typeof state) => unknown) => select(state), {
    getState: () => state
  })
}))
vi.mock('@/components/status-bar/usage/use-owner-usage-rate-limits', () => ({
  useOwnerUsageRateLimits: (rateLimits: unknown) => ({ rateLimits, remoteOwner: null }),
  getUsageOwnerHostScope: () => ({ kind: 'local' })
}))
vi.mock('../session/options/controls/NativeChatHarnessSwitcherPopover', () => ({
  useHarnessSwitcherObservedEntries: ({ activeAgent }: { activeAgent: string }) => ({
    entries: [
      {
        agent: 'codex',
        surfaces: ['chat'],
        catalog: {
          models: [
            { id: 'fast', label: 'Fast' },
            { id: 'pro', label: 'Pro' }
          ]
        }
      },
      {
        agent: 'antigravity',
        surfaces: ['chat'],
        catalog: { models: [{ id: 'gemini', label: 'Gemini' }] }
      }
    ].filter((row) => row.agent !== activeAgent)
  })
}))
vi.mock('../composer/submit/native-chat-structured-user-action', () => ({
  completeNativeChatStructuredUserAction: vi.fn()
}))

const turnItemId = 'legacy:claude:session:turn'
const prompt = 'Review [Image #1]\n\nKeep the original formatting.'
const row = (itemId: string, body: AgentJournalRenderItem['body']): AgentJournalRenderItem => ({
  itemId,
  body,
  sequence: 1,
  observedAt: 1,
  revision: 1
})
const items: AgentJournalRenderItem[] = [
  row('opener', {
    kind: 'message',
    role: 'user',
    blocks: [
      { type: 'text', text: prompt },
      { type: 'image-ref', path: 'first.png' },
      { type: 'image-ref', path: 'second.png' }
    ]
  }),
  row(turnItemId, {
    kind: 'turn',
    turnId: 'turn',
    state: 'completed',
    outcome: 'failure',
    userItemId: 'opener'
  }),
  {
    ...row('limit', {
      kind: 'status',
      tone: 'warning',
      ...agentSessionFailureWords(
        { kind: 'usageLimitReached' },
        { surface: 'row', agentName: 'Claude' }
      )
    }),
    turnScope: { kind: 'turn', turnItemId }
  }
]
const send = vi.fn(() => true)
const switchTo = vi.fn(async () => true)
const onError = vi.fn()
const selectModel = vi.fn()

const context = {
  hostLabel: null,
  remoteHost: false,
  continueAvailable: false,
  offeredTurnItemId: null,
  continueNow: vi.fn(),
  continueUsageLimit: vi.fn(),
  usageLimitTurnItemId: null
}

function Transcript({
  active = 'claude',
  checking = false,
  rows = items
}: {
  checking?: boolean
  active?: string
  rows?: AgentJournalRenderItem[]
}) {
  const transport: NativeChatStructuredComposerTransport = {
    send,
    sendBlockedReason: checking ? 'Checking availability' : undefined,
    capturePresentation: () => () => true,
    dispatchCommand: async () => ({ handled: false, accepted: false, error: null }),
    optionsSurface: {
      getSnapshot: () => [],
      setOption: async (id, value) => {
        selectModel(id, value)
        return {
          snapshot: transport.optionSnapshot.map((item) =>
            item.kind.type === 'select'
              ? { ...item, kind: { ...item.kind, currentValue: String(value) } }
              : item
          )
        }
      },
      invokeAction: async () => ({ snapshot: [] }),
      subscribe: () => () => {}
    },
    optionSnapshot: [
      {
        id: 'model',
        label: 'Model',
        kind: {
          type: 'select',
          currentValue: 'chosen',
          choices: [
            { value: 'chosen', label: 'Selected model' },
            { value: 'another', label: 'Next model' }
          ]
        },
        valueSource: 'applied',
        transport: 'agent-session',
        settable: true
      }
    ],
    onError,
    runtime: 'local',
    runtimeEnvironmentId: null,
    sessionId: 'chat',
    harnessSwitch: {
      switchTo,
      activeAgent: active,
      selectedAgent: active,
      idleOnly: true,
      switching: false,
      pendingSwitch: null
    }
  }
  const usageLimitRetry = useUsageLimitRetry(rows, [], transport, false)
  const view = useMemo(() => ({ ...context, usageLimitRetry }), [usageLimitRetry])
  return (
    <NativeChatKnotportStopContext.Provider value={view}>
      <NativeChatUsageLimitRetry turnItemId="older" />
      <NativeChatUsageLimitRetry turnItemId={turnItemId} />
    </NativeChatKnotportStopContext.Provider>
  )
}
beforeEach(() => {
  vi.clearAllMocks()
  state.rateLimits.codex = reading('codex', 46)
  state.rateLimits.antigravity = reading('antigravity', 70)
})
afterEach(cleanup)

it('only retries the latest failed root user turn with recoverable attachments', () => {
  expect(latestUsageLimitRetry(items, [])?.source).toBe('claude')
  expect(
    latestUsageLimitRetry(
      [...items, row('reply', { kind: 'message', role: 'assistant', blocks: [] })],
      []
    )
  ).toBeNull()
  expect(
    latestUsageLimitRetry([...items, row('new', { kind: 'message', role: 'user', blocks: [] })], [])
  ).toBeNull()
  expect(
    latestUsageLimitRetry(
      [
        row('opener', {
          kind: 'message',
          role: 'user',
          blocks: [
            { type: 'text', text: 'Prompt' },
            { type: 'image-ref', alt: 'Unavailable' }
          ]
        }),
        ...items.slice(1)
      ],
      []
    )
  ).toBeNull()
})
it('resolves the provider echo to the exact stored client message', () => {
  const aliased = [{ ...items[0], itemId: 'knotport:original' }, ...items.slice(1)]
  expect(latestUsageLimitRetry(aliased, [])).toBeNull()
  const retry = latestUsageLimitRetry(aliased, [
    { clientMessageId: 'original', dispatchState: 'accepted', providerItemId: 'opener' }
  ])
  expect(retry?.text).toBe(prompt)
  expect(retry?.attachments.map((item) => item.path)).toEqual(['first.png', 'second.png'])
})

it('switches once before replaying the original prompt and ordered images without old overrides', async () => {
  const view = render(<Transcript />)
  const button = view.getByRole('button', { name: 'Retry with Codex' })
  fireEvent.click(button)
  fireEvent.click(button)
  await waitFor(() => expect(view.queryByText('Retry with Codex')).toBeNull())
  expect(switchTo).toHaveBeenCalledTimes(1)
  expect(switchTo).toHaveBeenCalledWith('codex', undefined)
  expect(send).not.toHaveBeenCalled()
  view.rerender(<Transcript active="codex" checking />)
  expect(send).not.toHaveBeenCalled()
  view.rerender(<Transcript active="codex" />)
  await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
  expect(view.queryByRole('button')).toBeNull()
  expect(send).toHaveBeenCalledTimes(1)
  expect(send).toHaveBeenCalledWith(
    prompt,
    [
      { path: 'first.png', id: '0' },
      { path: 'second.png', id: '1' }
    ],
    expect.objectContaining({ callerKeepsText: true })
  )
  view.rerender(
    <Transcript
      active="codex"
      rows={[...items, row('next', { kind: 'message', role: 'user', blocks: [] })]}
    />
  )
  expect(view.queryByRole('button')).toBeNull()
})
it('chooses a different provider and model directly from the menu', async () => {
  const view = render(<Transcript />)
  fireEvent.keyDown(view.getByRole('button', { name: 'Choose a model and retry' }), {
    key: 'Enter'
  })
  fireEvent.click(await view.findByText('Antigravity · Gemini'))
  await waitFor(() => expect(switchTo).toHaveBeenCalledWith('antigravity', { model: 'gemini' }))
  view.rerender(<Transcript active="antigravity" />)
  await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
})
it('honors a manual model switch without writing over it', async () => {
  const view = render(<Transcript active="antigravity" />)
  fireEvent.click(view.getByText('Retry with Selected model'))
  await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
  expect(switchTo).not.toHaveBeenCalled()
  expect(send).toHaveBeenCalledTimes(1)
  expect(view.queryByRole('button')).toBeNull()
})
it('offers the active provider’s other models after a manual switch', async () => {
  const view = render(<Transcript active="codex" />)
  fireEvent.keyDown(view.getByRole('button', { name: 'Choose a model and retry' }), {
    key: 'Enter'
  })
  fireEvent.click(await view.findByText('Codex · Next model'))
  await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
  expect(selectModel).toHaveBeenCalledWith('model', 'another')
  expect(switchTo).not.toHaveBeenCalled()
})
it('cancels an outstanding switch if a new request supersedes the failure', async () => {
  const view = render(<Transcript />)
  fireEvent.click(view.getByText('Retry with Codex'))
  await waitFor(() => expect(view.queryByText('Retry with Codex')).toBeNull())
  view.rerender(
    <Transcript
      active="codex"
      rows={[
        ...items,
        row('next', {
          kind: 'message',
          role: 'user',
          blocks: [{ type: 'text', text: 'New question' }]
        })
      ]}
    />
  )
  expect(send).not.toHaveBeenCalled()
  expect(view.queryByRole('button')).toBeNull()
})
it('never sends on a refused switch', async () => {
  switchTo.mockResolvedValueOnce(false)
  const view = render(<Transcript />)
  fireEvent.click(view.getByText('Retry with Codex'))
  await waitFor(() => expect(onError).toHaveBeenCalledWith(expect.any(String)))
  expect(send).not.toHaveBeenCalled()
})
it.each(['unavailable', 'ok'])(
  'opens usage with a second exhausted or signed-out provider (%s)',
  (status) => {
    state.rateLimits.codex = reading('codex', 100)
    state.rateLimits.antigravity = { ...reading('antigravity', 100), status }
    const view = render(<Transcript />)
    expect(view.queryByText(/Retry with/)).toBeNull()
    fireEvent.click(view.getByText('View usage'))
    expect(state.openSettingsTarget).toHaveBeenCalledWith(
      expect.objectContaining({ pane: 'stats' })
    )
    expect(state.openSettingsPage).toHaveBeenCalledTimes(1)
  }
)
