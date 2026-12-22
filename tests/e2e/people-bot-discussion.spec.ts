// A bot-to-bot discussion in a group stays one folded card: its turns never reach the main transcript, the
// unread count, the sidebar preview or a thread, and they open read only under the card.
import { expect, type Page } from '@stablyai/playwright-test'
import {
  AVA,
  BEN,
  CONV_ID,
  makeBotDelegation,
  makeBotMember,
  makeConversation,
  makeDelegationEvent,
  makeDiscussion,
  makeDiscussionTurn,
  makeServerMessage,
  makeSyncEvent
} from '../../src/main/people/chat/chat-store-test-fixtures'
import { BotIdSchema } from '../../src/shared/conversations/chat-view'
import type { MessageSnapshot } from '../../src/shared/conversations/chat-wire'
import type { DiscussionSnapshot } from '../../src/shared/conversations/discussion'
import type { DelegationSnapshot } from '../../src/shared/conversations/delegation-wire'
import { AccountIdSchema } from '../../src/shared/conversations/people'
import { test as base } from './desktop/electron-fixtures/knotport-app'
import {
  peopleCloudEnv,
  signInToPeopleCloud,
  startPeopleCloud,
  type PeopleCloud
} from './desktop/electron-fixtures/people-cloud'

const CAL = AccountIdSchema.parse('acct_0a1b2c3d4e5f60718293a4b5c6d7e8f9')
const TOPIC = 'Split the launch budget'
const RESULT = 'Finance keeps 60k and marketing gets 40k.'
const turnTexts = [1, 2, 3, 4, 5, 6].map((turn) => `Turn ${turn} of the talk`)

function openedGroup(viewer: typeof AVA) {
  const direct = makeConversation()
  const cal = { ...direct.members[1]!, account_id: CAL, display_name: 'Cal' }
  const roles = new Map([[BEN, 'owner' as const]])
  return {
    ...direct,
    kind: 'group' as const,
    group_title: 'Launch group',
    speaking_mode: 'when_mentioned' as const,
    members: [...direct.members, cal].map((member) => ({
      ...member,
      role: roles.get(member.account_id) ?? ('member' as const)
    })),
    bot_members: [
      makeBotMember(BotIdSchema.parse('bot_ava'), AVA, 'Finance', 'active'),
      makeBotMember(BotIdSchema.parse('bot_ben'), BEN, 'Marketing', 'active')
    ],
    preferences: { ...direct.preferences, account_id: viewer }
  }
}

/** Opens the discussion, then writes its turns, as the service would announce them. */
function discussionStream(cloud: PeopleCloud) {
  const { state } = cloud
  let version = 0
  const push = (type: string, payload: Record<string, unknown>): void => {
    state.events.push(makeSyncEvent(state.events.length + 1, type, payload))
  }
  const store = (message: MessageSnapshot): void => {
    state.messages.push(message)
    state.conversations = state.conversations.map((conversation) => ({
      ...conversation,
      latest_message_sequence: message.conversation_sequence
    }))
    push('message.created', { message, conversation: state.conversations[0] })
  }
  const snapshot = (
    discussion: Partial<DiscussionSnapshot>,
    overrides: Partial<DelegationSnapshot> = {}
  ): DelegationSnapshot => {
    version += 1
    const delegation = makeBotDelegation({
      version,
      discussion: makeDiscussion({ version, ...discussion }),
      ...overrides
    })
    state.delegations = [delegation]
    return delegation
  }
  const update = (...args: Parameters<typeof snapshot>): void => {
    const delegation = snapshot(...args)
    push('discussion.updated', { delegation, event: makeDelegationEvent(delegation) })
  }
  return {
    open: () => {
      const delegation = snapshot({})
      const message: MessageSnapshot = {
        ...makeServerMessage(1, AVA, TOPIC),
        id: delegation.origin_message_id,
        kind: 'delegation',
        sender_kind: 'bot',
        sender_bot_id: delegation.from_bot_id,
        metadata: {
          delegation_id: delegation.delegation_id,
          discussion_thread_id: makeDiscussion().thread_id
        }
      }
      store(message)
      push('delegation.created', {
        delegation,
        event: makeDelegationEvent(delegation),
        origin_message: message
      })
    },
    turn: (turn: number, text: string) => {
      const message = makeDiscussionTurn(turn, text)
      store(message)
      const speaker = turn % 2 === 1 ? 'bot_ava' : 'bot_ben'
      update(
        turn === 6
          ? {
              phase: 'paused',
              pause_reason: 'budget',
              turn_count: turn,
              next_speaker_bot_id: speaker,
              last_turn_message_id: message.id
            }
          : { turn_count: turn, next_speaker_bot_id: speaker, last_turn_message_id: message.id },
        { state: 'accepted' }
      )
    },
    conclude: () =>
      update(
        { phase: 'closed', outcome: 'concluded', turn_count: 6, next_speaker_bot_id: null },
        { state: 'done', result_text: RESULT, settled_at: new Date().toISOString() }
      )
  }
}

const test = base.extend<{ viewer: typeof AVA; cloud: PeopleCloud }>({
  viewer: [AVA, { option: true }],
  cloud: async ({ viewer }, provideFixture) => {
    const cloud = await startPeopleCloud({
      accountId: viewer,
      displayName: viewer === AVA ? 'Ava' : 'Cal',
      conversations: [openedGroup(viewer)],
      messages: [],
      delegations: [],
      events: []
    })
    await provideFixture(cloud)
    await cloud.close()
  },
  knotportAppExtraEnv: async ({ cloud }, provideFixture) => {
    await provideFixture(peopleCloudEnv(cloud))
  },
  seedTestRepo: false
})

const sync = { timeout: 30_000 }
const groupRow = (page: Page) => page.locator(`[data-unified-group-row="${CONV_ID}"]`)

test.describe('a member who owns neither bot', () => {
  test.use({ viewer: CAL })

  test('sees one unread card, no thread, and no controls', async ({
    cloud,
    electronApp,
    sharedPage: page
  }) => {
    await signInToPeopleCloud(electronApp, page)
    const row = groupRow(page)
    await expect(row).toBeVisible(sync)
    const discussion = discussionStream(cloud)
    discussion.open()
    turnTexts.forEach((text, index) => discussion.turn(index + 1, text))

    await expect(row).toContainText(TOPIC, sync)
    // Six turns later only the card itself is unread.
    await expect
      .poll(
        () =>
          page.evaluate(async (id) => {
            const snapshot = await window.api.chat.snapshot()
            const group =
              snapshot.status === 'ready' ? snapshot.groups.find((entry) => entry.id === id) : null
            return group?.unreadCount
          }, CONV_ID),
        sync
      )
      .toBe(1)
    await expect(row.getByText('1', { exact: true })).toBeVisible()
    await expect(row).not.toContainText('of the talk')

    await row.click()
    await expect(page.locator('[data-discussion-status]')).toHaveText('Paused after 6 turns', sync)
    await expect(page.getByRole('button', { name: 'Continue', exact: true })).toHaveCount(0)
    await expect(page.locator('[data-conversation-thread-row]')).toHaveCount(0)
  })
})

test('an owner reads the turns under one card and sees it conclude in place', async ({
  cloud,
  electronApp,
  sharedPage: page
}) => {
  await signInToPeopleCloud(electronApp, page)
  await expect(groupRow(page)).toBeVisible(sync)
  const discussion = discussionStream(cloud)
  discussion.open()
  await groupRow(page).click()
  const card = page.getByRole('group', { name: `Discussion: ${TOPIC}` })
  await expect(card).toHaveCount(1, sync)

  turnTexts.forEach((text, index) => discussion.turn(index + 1, text))
  await expect(card.locator('[data-discussion-status]')).toHaveText('Paused after 6 turns', sync)
  await expect(card).toHaveCount(1)
  await expect(card.getByRole('button', { name: 'Continue', exact: true })).toBeVisible()
  await expect(page.getByText('of the talk')).toHaveCount(0)
  await expect(page.locator('[data-conversation-thread-row]')).toHaveCount(0)

  await card.getByRole('button', { name: 'Show turns' }).click()
  const turns = card.locator('[data-discussion-turn]')
  await expect(turns).toHaveCount(6)
  for (const [index, text] of turnTexts.entries()) {
    await expect(turns.nth(index)).toContainText(text)
  }
  await expect(card.getByRole('textbox')).toHaveCount(0)
  await card.getByRole('button', { name: 'Hide turns' }).click()
  await expect(page.getByText('of the talk')).toHaveCount(0)

  discussion.conclude()
  await expect(card.locator('[data-discussion-status]')).toHaveText('Agreed', sync)
  await expect(card.locator('[data-discussion-result]')).toHaveText(RESULT)
  await expect(card.locator('[data-discussion-actions]')).toHaveCount(0)
})
