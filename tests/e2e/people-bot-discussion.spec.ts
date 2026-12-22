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
const ASK = 'Please split the launch budget between you.'
const PROPOSAL = 'Finance keeps $60k, and marketing gets $40k for the event on March 3.'
const ASK_APPROVAL =
  'We have a proposal: finance keeps $60k and marketing gets $40k for the launch event on March 3. Ava and Ben, please approve it on the card above.'
const CONFIRMED =
  'Ava and Ben both approved. Finance keeps $60k, and marketing books the March 3 event with its $40k.'
const STEER = '@Marketing keep the launch event, whatever else goes.'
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
  /** Places a message last in the conversation, whatever number its fixture has. */
  const store = (fixture: MessageSnapshot): void => {
    const message = {
      ...fixture,
      conversation_sequence: state.messages.length + 1,
      created_at: new Date().toISOString()
    }
    state.messages.push(message)
    state.conversations = state.conversations.map((conversation) => ({
      ...conversation,
      latest_message_sequence: message.conversation_sequence
    }))
    push('message.created', { message, conversation: state.conversations[0] })
  }
  // Past the numbers the card and its turns are made from.
  const mainChat = (text: string): MessageSnapshot =>
    makeServerMessage(state.messages.length + 50, BEN, text)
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
  const update = (...args: Parameters<typeof snapshot>): DelegationSnapshot => {
    const delegation = snapshot(...args)
    push('discussion.updated', { delegation, event: makeDelegationEvent(delegation) })
    return delegation
  }
  /** The opening bot's own message about the discussion, as the service stamps it. */
  const reportOf = (text: string, status: string): MessageSnapshot => ({
    ...mainChat(text),
    sender_account_id: AVA,
    kind: 'bot_reply',
    sender_kind: 'bot',
    sender_bot_id: BotIdSchema.parse('bot_ava'),
    metadata: {
      discussion_outcome: { id: makeBotDelegation().delegation_id, topic: TOPIC, status }
    }
  })
  const approved: { account_id: string; approved_at: string }[] = []
  const awaiting = (): Partial<DiscussionSnapshot> => ({
    phase: 'paused',
    pause_reason: 'approval',
    turn_count: 4,
    next_speaker_bot_id: 'bot_ben',
    approval: { required_account_ids: [AVA, BEN], approved: [...approved] }
  })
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
    say: (text: string) => store(mainChat(text)),
    /** The bots agree on something both owners have to approve, and the opening bot says so. */
    propose: () => {
      store(makeDiscussionTurn(4, PROPOSAL))
      update(awaiting(), { state: 'accepted' })
      store(reportOf(ASK_APPROVAL, 'awaiting_approval'))
    },
    approve: (accountId: typeof AVA): DelegationSnapshot => {
      approved.push({ account_id: accountId, approved_at: new Date().toISOString() })
      if (approved.length < 2) {
        return update(awaiting(), { state: 'accepted' })
      }
      const outcome = reportOf(CONFIRMED, 'agreed')
      store(outcome)
      return update(
        {
          ...awaiting(),
          phase: 'closed',
          pause_reason: null,
          outcome: 'concluded',
          next_speaker_bot_id: null,
          outcome_message_id: outcome.id
        },
        { state: 'done', result_text: PROPOSAL, settled_at: new Date().toISOString() }
      )
    },
    /** Someone mentioned a bot of the pair in the main chat, so the paused discussion goes on. */
    steer: () => {
      store(mainChat(STEER))
      update({ turn_count: 6, turn_budget: 12 }, { state: 'accepted' })
    },
    conclude: () => {
      // The service closes the discussion and posts its outcome to the main chat together.
      const outcome = reportOf(RESULT, 'agreed')
      store(outcome)
      update(
        {
          phase: 'closed',
          outcome: 'concluded',
          turn_count: 6,
          next_speaker_bot_id: null,
          outcome_message_id: outcome.id
        },
        { state: 'done', result_text: RESULT, settled_at: new Date().toISOString() }
      )
    }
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
              snapshot.status === 'ready' ? snapshot.groups?.find((entry) => entry.id === id) : null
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

  test('reads what waits for approval, and may not approve it', async ({
    cloud,
    electronApp,
    sharedPage: page
  }) => {
    await signInToPeopleCloud(electronApp, page)
    await expect(groupRow(page)).toBeVisible(sync)
    const discussion = discussionStream(cloud)
    discussion.open()
    discussion.propose()
    await groupRow(page).click()
    await expect(page.locator('[data-discussion-status]')).toHaveText(
      'Waiting for Ava and Ben to approve',
      sync
    )
    await expect(page.locator('[data-discussion-actions]')).toHaveCount(0)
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
  discussion.say(ASK)
  discussion.open()
  await groupRow(page).click()
  const card = page.getByRole('group', { name: `Discussion: ${TOPIC}` })
  await expect(card).toHaveCount(1, sync)
  const rowOf = (text: string) => page.locator('[data-contact-message]', { hasText: text })
  await expect(rowOf(ASK)).toBeVisible()
  // The two bots share one square, where and as large as the avatar of the message above.
  const boxOf = async (locator: ReturnType<typeof rowOf>) => (await locator.boundingBox())!
  const avatar = await boxOf(rowOf(ASK).locator('img').first())
  const square = await boxOf(card.locator('[data-discussion-pair-avatar]'))
  expect([square.width, square.height]).toEqual([24, 24])
  expect([square.x, square.width, square.height]).toEqual([avatar.x, avatar.width, avatar.height])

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
  await expect(card).not.toContainText('can post here')
  // Only the chat itself scrolls, so no turn is cut at the edge of a box inside the card.
  expect(
    await card.evaluate((node) =>
      [node, ...node.querySelectorAll('ol, li, li *')].every(
        (part) => getComputedStyle(part).overflowY !== 'auto'
      )
    )
  ).toBe(true)
  await card.getByRole('button', { name: 'Hide turns' }).click()
  await expect(page.getByText('of the talk')).toHaveCount(0)

  // A person steers it from the main chat: their message stays there and the discussion goes on.
  discussion.steer()
  await expect(card.locator('[data-discussion-status]')).toHaveText(
    'Discussing · turn 7 of 12',
    sync
  )
  await expect(rowOf(STEER)).toBeVisible()
  await expect(card).not.toContainText(STEER)

  discussion.conclude()
  await expect(card.locator('[data-discussion-status]')).toHaveText('Agreed', sync)
  await expect(card.locator('[data-discussion-result]')).toHaveText(RESULT)
  await expect(card.locator('[data-discussion-actions]')).toHaveCount(0)
  // The outcome is also a plain reply of the bot's in the main chat, below the card.
  const outcome = page.locator('[data-native-chat-message-author="agent"]', { hasText: RESULT })
  await expect(outcome).toHaveCount(1)
  await expect(outcome).toContainText('Finance')
  expect((await boxOf(outcome)).y).toBeGreaterThan((await boxOf(card)).y)
  await expect(groupRow(page)).toContainText(RESULT, sync)
  await card.getByRole('button', { name: 'Show turns' }).click()
  await expect(turns).toHaveCount(6)
  await expect(card.locator('[data-discussion-result]')).toHaveCount(0)
})

test('an agreement that spends money counts once both owners approved it', async ({
  cloud,
  electronApp,
  sharedPage: page
}) => {
  await signInToPeopleCloud(electronApp, page)
  await expect(groupRow(page)).toBeVisible(sync)
  const discussion = discussionStream(cloud)
  const controls: string[] = []
  cloud.state.onDiscussionControl = (action) => {
    controls.push(action)
    return discussion.approve(AVA)
  }
  discussion.say(ASK)
  discussion.open()
  turnTexts.slice(0, 3).forEach((text, index) => discussion.turn(index + 1, text))
  discussion.propose()
  await groupRow(page).click()
  const card = page.getByRole('group', { name: `Discussion: ${TOPIC}` })
  const status = card.locator('[data-discussion-status]')
  const action = (name: string) => card.getByRole('button', { name, exact: true })
  const reports = page.locator('[data-native-chat-message-author="agent"]')
  await expect(status).toHaveText('Waiting for your approval', sync)
  await expect(reports).toHaveCount(1, sync)
  await expect(reports).toContainText(ASK_APPROVAL)
  await expect(action('Decline')).toBeVisible()
  await expect(action('Continue')).toHaveCount(0)

  // Asking for changes is an ordinary message to the own bot, ready to be finished.
  const composer = page.locator('[data-native-chat-root] textarea').last()
  await action('Request changes').click()
  await expect(composer).toHaveValue('@Finance ')
  await expect(composer).toBeFocused()
  await expect(page.getByRole('listbox')).toHaveCount(0)
  await composer.fill('')

  await action('Approve').click()
  await expect(status).toHaveText('You approved · Waiting for Ben', sync)
  await expect(action('Approve')).toHaveCount(0)
  expect(controls).toEqual(['approve'])

  discussion.approve(BEN)
  await expect(status).toHaveText('Agreed · Confirmed by Ava and Ben', sync)
  await expect(card.locator('[data-discussion-actions]')).toHaveCount(0)
  await expect(reports).toHaveCount(2, sync)
  await expect(reports.last()).toContainText(CONFIRMED)
  await expect(page.locator('[data-native-chat-root]').getByText(CONFIRMED)).toHaveCount(1)
})
