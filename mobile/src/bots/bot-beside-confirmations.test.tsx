// @vitest-environment happy-dom
// Every way the phone says yes to a proposal: refused because something open may be that work, the owner
// reads what it is, and only their next yes to that same thing says they did.
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { BESIDE_READ_MS } from '../../../src/shared/bots/bot-beside-confirm'
import { botFailure } from '../../../src/shared/bots/bot-failure-copy'
import {
  useMobileBriefedProposals,
  type MobileBriefedProposals
} from '../session/native-chat/transcript/bot-cards/use-mobile-briefed-proposals'
import {
  useMobileGoalPlan,
  type MobileGoalPlanState
} from '../session/native-chat/transcript/bot-cards/use-mobile-goal-plan'
import type { RpcClient } from '../transport/rpc/rpc-client-contract'
import { botFailureMessage } from './bot-failure-message'
import { commentOnBotItem, setBotItemsStatus } from './items/bot-item-operations'
import { useBotUpNext } from './use-bot-up-next'

vi.mock('../i18n/use-mobile-translation', () => ({
  useMobileTranslation: () => (_key: string, fallback: string) => fallback
}))
vi.mock('../platform/haptics/haptics', () => ({ triggerError: vi.fn(), triggerSelection: vi.fn() }))
vi.mock('../session/native-chat/transcript/bot-cards/subscribe-goal-changes', () => ({
  subscribeGoalChanges: () => () => {}
}))

const YES = [
  'bots.suggestions.start',
  'bots.proposals.respond',
  'bots.proposals.confirmPlan',
  'bots.items.owner.comment',
  'bots.items.owner.status'
]
const PLAN = {
  planId: 'plan',
  botId: 'chief',
  standing: 'confirmed',
  expiresAt: 2,
  snoozeUntil: 2,
  lines: []
}
let sent: Record<string, unknown>[]
let refuses: boolean
const sendRequest = vi.fn(async (method: string, params: Record<string, unknown>) => {
  const reply = { id: '1', _meta: { runtimeId: 'r' } }
  if (!YES.includes(method)) {
    return { ...reply, ok: true, result: { proposals: [], missing: [], plan: null } }
  }
  sent.push(params)
  const data = {
    botFailure: botFailure('proposalBeside', { title: 'See to the lease', confirm: 'told-1' })
  }
  return refuses
    ? { ...reply, ok: false, error: { code: 'bot_failure', message: 'It may be open.', data } }
    : { ...reply, ok: true, result: { ask: 'Do it.', plan: PLAN } }
})
// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: these only send requests and ask how it is connected
const client = {
  sendRequest,
  getState: () => 'connected',
  getLastConnectedAt: () => 1,
  onStateChange: () => () => {}
} as unknown as RpcClient

const showToast = vi.fn()
let root: Root
let start: ReturnType<typeof useBotUpNext>['start']
let answer: MobileBriefedProposals['answer']
let confirmPlan: MobileGoalPlanState['confirm']
const NO_REFS: [] = []
function Harness({ planId }: { planId: string }) {
  start = useBotUpNext({
    client,
    botId: 'chief',
    upNext: undefined,
    showing: false,
    showToast,
    onStart: vi.fn(),
    onStarted: vi.fn(),
    refresh: vi.fn(),
    online: true
  }).start
  answer = useMobileBriefedProposals(client, 'briefing', NO_REFS).answer
  confirmPlan = useMobileGoalPlan(client, 'chief', planId).confirm
  return null
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  sent = []
  root = createRoot(document.createElement('div'))
})
afterEach(() => {
  act(() => root.unmount())
  vi.clearAllMocks()
  vi.useRealTimers()
})

/** Each says yes to one thing, and resolves to what its owner is told when that is refused. */
const WAYS: [string, (id: string) => Promise<string | null>][] = [
  [
    'Start in Up next',
    async (id) => {
      showToast.mockReset()
      await act(async () => start?.({ id, title: 'T', why: 'W', ask: 'A', createdAt: 1 }))
      return showToast.mock.calls[0]?.[0] ?? null
    }
  ],
  ['a card', (id) => said(() => answer({ botId: 'docs', id }, { action: 'accept' }, []))],
  ['a plan', () => said(() => confirmPlan())],
  ['an answer on the item', async (id) => refusal(await commentOnBotItem(client, id, 'Go ahead'))],
  [
    'In progress',
    async (id) => refusal(await setBotItemsStatus(client, [id], 'working', undefined, true))
  ]
]
const refusal = (outcome: { kind: string; message?: string }): string | null =>
  outcome.kind === 'refused' ? (outcome.message ?? '') : null
async function said(yes: () => Promise<void>): Promise<string | null> {
  let why: string | null = null
  await act(async () => {
    await yes().catch((error: unknown) => {
      why = botFailureMessage(error)
    })
  })
  return why
}

it.each(WAYS)('%s says back what its owner was told of, and nothing before', async (way, yes) => {
  const on = async (id: string): Promise<string | null> => {
    act(() => root.render(<Harness planId={id} />))
    return yes(id)
  }
  refuses = true
  expect(await on(`one ${way}`)).toContain('See to the lease')
  // The second tap of a double tap comes before anybody could read that, and is refused the same.
  await on(`one ${way}`)
  refuses = false
  vi.setSystemTime(Date.now() + BESIDE_READ_MS)
  expect(await on(`another ${way}`)).toBeNull()
  expect(sent).toHaveLength(3)
  sent.forEach((params) => expect(params).not.toHaveProperty('confirmBeside'))
  await on(`one ${way}`)
  expect(sent.at(-1)).toMatchObject({ confirmBeside: ['told-1'] })
})
