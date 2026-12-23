// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type * as BotCatalog from '@/lib/bot-catalog'
import type * as BotHosts from '@/lib/bot-hosts'
import { makeTestBot } from '../../../../shared/bots/bot.test-fixture'
import { makeTestBotItem } from '../../../../shared/bots/bot-item.test-fixture'
import type { BotItem } from '../../../../shared/bots/bot-items'
import {
  BotIdSchema,
  ConversationIdSchema,
  type GroupBotMemberView
} from '../../../../shared/conversations/chat-view'
import { AccountIdSchema, type AccountId } from '../../../../shared/conversations/people'
import { ConversationHomeBody } from './ConversationHomeBody'

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  openHome: vi.fn(async () => true),
  openItem: vi.fn()
}))
vi.mock('@/lib/bot-hosts', async (importOriginal) => ({
  ...(await importOriginal<typeof BotHosts>()),
  callBotRpc: mocks.rpc
}))
vi.mock('@/lib/bot-host-views', () => ({ useBotHostOffline: () => false }))
vi.mock('@/lib/bot-catalog', async (importOriginal) => ({
  ...(await importOriginal<typeof BotCatalog>()),
  openBotHomeTab: mocks.openHome
}))
vi.mock('../bots/items/bot-item-open', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  openBotItem: mocks.openItem
}))

const ME = AccountIdSchema.parse('acct_me')
const PEER = AccountIdSchema.parse('acct_peer')
const HERE = ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334401')
const ELSEWHERE = '0193a600-1122-7000-8abc-001122334499'

function member(botId: string, ownerAccountId: AccountId): GroupBotMemberView {
  return {
    kind: 'bot',
    botId: BotIdSchema.parse(botId),
    ownerAccountId,
    invitedByAccountId: ownerAccountId,
    displayName: 'Builder',
    avatarDescriptor: {
      source: 'generated',
      style: 'gaze-3d',
      seed: 'builder',
      rendererVersion: null,
      uploadedAsset: null,
      version: 1
    },
    agentKind: 'claude',
    accessScope: 'participant_conversations',
    mentionableBy: 'members',
    speakingMode: 'when_mentioned',
    membershipState: 'active',
    hostOnline: true,
    joinedAt: '2026-12-08T00:00:00.000Z',
    leftAt: null
  }
}

function linkedItem(
  number: number,
  title: string,
  kind: 'dm' | 'group',
  id: string,
  fields: Partial<BotItem> = {}
): BotItem {
  const ref = `knotport://people/${kind}/${id}`
  return makeTestBotItem(number, { title, links: [{ kind: 'url', ref }], ...fields })
}

/** The panel of the conversation with one bot in it. A bot id per test: a bot's items stay read. */
function show(botId: string, owner: AccountId, scopeKind: 'people' | 'group' = 'people') {
  const bot = makeTestBot({ id: botId, name: 'Builder', hostId: 'local' })
  const view = render(
    <TooltipProvider>
      <ConversationHomeBody
        tabScopeKey={`test:${botId}`}
        scopeKind={scopeKind}
        scopeId={scopeKind === 'people' ? PEER : HERE}
        conversationId={HERE}
        accountId={ME}
        title="Riya"
        subtitle=""
        avatar={null}
        memberBots={[bot]}
        botMembers={[member(botId, owner)]}
        resolvePersonName={(id) => id}
        personOf={(id) => ({ name: id, avatarUrl: null })}
        resolveBotName={() => 'Builder'}
      />
    </TooltipProvider>
  )
  return { bot, view }
}

/** The bot's Home holds these; the conversation's own store holds nothing. */
function homeHolds(items: BotItem[]): void {
  mocks.rpc.mockImplementation(async (bot, method) => ({
    items:
      method === 'bots.items.owner.list' && !bot.itemsPeopleScope
        ? items.map((item) => ({ ...item, owner: { botId: bot.id, name: bot.name } }))
        : [],
    counts: {},
    seenEventId: 'e1'
  }))
}

beforeEach(() => vi.clearAllMocks())
afterEach(cleanup)

it.each(['people', 'group'] as const)(
  'lists the owner’s open Home items that link to this %s chat, as private to them',
  async (scopeKind) => {
    const kind = scopeKind === 'people' ? 'dm' : 'group'
    homeHolds([
      linkedItem(7, 'Follow up here', kind, HERE),
      linkedItem(8, 'Follow up elsewhere', kind, ELSEWHERE),
      linkedItem(9, 'Finished follow-up', kind, HERE, { status: 'done' })
    ])
    const { bot } = show(`mine-${scopeKind}`, ME, scopeKind)
    const row = (await screen.findByText('Follow up here')).closest('button')!
    expect(row.textContent).toContain('#7')
    expect(screen.getByText('Private follow-ups')).toBeTruthy()
    expect(screen.getByText('Only you can see these')).toBeTruthy()
    expect(screen.queryByText('Follow up elsewhere')).toBeNull()
    expect(screen.queryByText('Finished follow-up')).toBeNull()
    expect(screen.queryByText('No tasks in this chat yet')).toBeNull()
    fireEvent.click(row)
    await waitFor(() => expect(mocks.openItem).toHaveBeenCalledOnce())
    expect(mocks.openHome.mock.calls[0]).toMatchObject([{ id: bot.id }])
    expect(mocks.openItem.mock.calls[0]).toMatchObject([{ id: bot.id }, 'uid-7'])
  }
)

it('neither reads nor lists the Home of a bot someone else owns', async () => {
  homeHolds([linkedItem(7, 'Follow up here', 'dm', HERE)])
  show('theirs', PEER)
  expect(await screen.findByText('No tasks in this chat yet')).toBeTruthy()
  expect(screen.queryByText('Private follow-ups')).toBeNull()
  expect(mocks.rpc.mock.calls.filter(([, method]) => method === 'bots.items.owner.list')).toEqual(
    []
  )
})
