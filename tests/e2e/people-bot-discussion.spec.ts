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
import {
  BotIdSchema,
  DelegationIdSchema,
  ServerMessageIdSchema
} from '../../src/shared/conversations/chat-view'
import type { MessageSnapshot } from '../../src/shared/conversations/chat-wire'
import type { DiscussionSnapshot } from '../../src/shared/conversations/discussion'
import type { DelegationSnapshot } from '../../src/shared/conversations/delegation-wire'
import { AccountIdSchema } from '../../src/shared/conversations/people'
import { test as base } from './desktop/electron-fixtures/knotport-app'
import {
  peopleCloudEnv,
  signInToPeopleCloud,
  startPeopleCloud,
  type PeopleCloud,
  type SentMessage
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

/** Something Ben asked of Ava before the discussion. */
function makeRequest(
  index: number,
  subject: string,
  overrides: Partial<DelegationSnapshot>
): DelegationSnapshot {
  const day = `2026-12-0${7 + index}T09:00:00.000000Z`
  return makeBotDelegation({
    delegation_id: DelegationIdSchema.parse(`0193a700-1111-7000-8000-00000000010${index}`),
    origin_message_id: ServerMessageIdSchema.parse(`0193a5e1-1b20-7000-9c01-00000000010${index}`),
    client_operation_id: `0193a700-1111-7000-8000-00000000020${index}`,
    from_kind: 'person',
    from_account_id: BEN,
    from_bot_id: null,
    to_kind: 'person',
    to_account_id: AVA,
    to_bot_id: null,
    purpose: 'handoff',
    subject,
    created_at: day,
    updated_at: day,
    ...overrides
  })
}

/** Opens the discussion, then writes its turns, as the service would announce them. */
function discussionStream(cloud: PeopleCloud, itemNumber?: number) {
  const { state } = cloud
  const earlier = state.delegations
  let version = 0
  // Everything is a minute after what came before it, the last of it close to now.
  let clock = Date.now() - 20 * 60_000
  const nextMoment = (): string => new Date((clock += 60_000)).toISOString()
  let opened = nextMoment()
  const ledger = (
    kind: string,
    actor: { account?: string; bot?: string } = {},
    rest: { turn_index?: number; payload?: Record<string, unknown> } = {}
  ): void => {
    state.discussionEvents = [
      ...(state.discussionEvents ?? []),
      {
        event_id: `event-${state.discussionEvents?.length ?? 0}`,
        event_kind: kind,
        actor_kind: actor.bot ? 'bot' : actor.account ? 'person' : 'system',
        actor_account_id: actor.account ?? null,
        actor_bot_id: actor.bot ?? null,
        created_at: new Date(clock).toISOString(),
        ...rest
      }
    ]
  }
  const comments: NonNullable<DelegationSnapshot['comments']> = []
  const steering: NonNullable<DiscussionSnapshot['steering_messages']> = []
  const push = (type: string, payload: Record<string, unknown>): void => {
    state.events.push(makeSyncEvent(state.events.length + 1, type, payload))
  }
  /** Places a message last in the conversation, whatever number its fixture has. */
  const store = (fixture: MessageSnapshot): MessageSnapshot => {
    const message = {
      ...fixture,
      conversation_sequence: state.messages.length + 1,
      created_at: nextMoment()
    }
    state.messages.push(message)
    state.conversations = state.conversations.map((conversation) => ({
      ...conversation,
      latest_message_sequence: message.conversation_sequence
    }))
    push('message.created', { message, conversation: state.conversations[0] })
    return message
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
      created_at: opened,
      updated_at: new Date(clock).toISOString(),
      ...(itemNumber ? { item_number: itemNumber, comments } : {}),
      discussion: makeDiscussion({ version, steering_messages: steering, ...discussion }),
      ...overrides
    })
    state.delegations = [delegation, ...earlier]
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
  const guide = (message: MessageSnapshot, from: string): void => {
    const { id, body, created_at } = message
    const sender_name = from === BEN ? 'Ben' : from === AVA ? 'Ava' : 'Cal'
    steering.push({ message_id: id, sender_user_id: from, sender_name, body, created_at })
  }
  return {
    open: () => {
      // The moment its card is posted, just below.
      opened = new Date(clock + 60_000).toISOString()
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
      ledger('opened', { account: AVA, bot: 'bot_ava' })
      push('delegation.created', {
        delegation,
        event: makeDelegationEvent(delegation),
        origin_message: message
      })
    },
    turn: (turn: number, text: string) => {
      const message = store(makeDiscussionTurn(turn, text))
      ledger(
        'turn_posted',
        turn % 2 === 1 ? { account: BEN, bot: 'bot_ben' } : { account: AVA, bot: 'bot_ava' },
        { turn_index: turn, payload: { message_id: message.id } }
      )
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
    /** Someone mentioned a bot of the pair while the two still talked. */
    guide: (text: string) => {
      guide(store(mainChat(text)), BEN)
      update({ turn_count: 2 }, { state: 'accepted' })
    },
    /** The viewer's own message arrives. One that mentions a bot of the pair sets them talking again. */
    receive: (sent: SentMessage): MessageSnapshot => {
      const message = store({ ...mainChat(sent.body), ...sent, sender_account_id: state.accountId })
      const mentioned = sent.mentions?.find((mention) => mention.kind === 'bot')
      if (mentioned?.kind === 'bot') {
        guide(message, state.accountId)
        const payload = { steering_message_id: message.id }
        ledger('resumed', { account: state.accountId }, { payload })
        update({ turn_count: 4, next_speaker_bot_id: mentioned.bot_id }, { state: 'accepted' })
      }
      return message
    },
    /** The viewer wrote under the item. The bots get it only where they listen to the viewer. */
    comment: (body: string, steers: boolean): DelegationSnapshot => {
      comments.push({
        comment_id: `comment-${comments.length}`,
        actor_account_id: state.accountId,
        body,
        steers,
        created_at: nextMoment()
      })
      if (steers) {
        // The service lists it with the chat's guidance too; it is drawn once.
        const { comment_id, created_at } = comments.at(-1)!
        const sender_user_id = state.accountId
        steering.push({
          message_id: comment_id,
          sender_user_id,
          body,
          created_at,
          source: 'comment'
        })
      }
      return update(awaiting(), { state: 'accepted' })
    },
    /** The bots agree on something both owners have to approve, and the opening bot says so. */
    propose: () => {
      const proposal = store(makeDiscussionTurn(4, PROPOSAL))
      const actor = { account: AVA, bot: 'bot_ava' }
      ledger('turn_posted', actor, { turn_index: 4, payload: { message_id: proposal.id } })
      ledger('paused', {}, { turn_index: 4, payload: { reason: 'approval' } })
      update(awaiting(), { state: 'accepted' })
      const report = store(reportOf(ASK_APPROVAL, 'awaiting_approval'))
      ledger('reported', actor, { payload: { message_id: report.id } })
    },
    approve: (accountId: typeof AVA): DelegationSnapshot => {
      approved.push({ account_id: accountId, approved_at: nextMoment() })
      ledger('approved', { account: accountId }, { turn_index: 4 })
      if (approved.length < 2) {
        return update(awaiting(), { state: 'accepted' })
      }
      ledger('closed', { account: accountId }, { payload: { outcome: 'concluded' } })
      const outcome = store(reportOf(CONFIRMED, 'agreed'))
      ledger('reported', { account: AVA, bot: 'bot_ava' }, { payload: { message_id: outcome.id } })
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

/** Types in the box docked under the opened item of an older service, which has only the chat. */
async function steerFromItem(page: Page, cloud: PeopleCloud, viewerName: string): Promise<void> {
  const discussion = discussionStream(cloud)
  const sent: SentMessage[] = []
  cloud.state.onMessage = (message) => {
    sent.push(message)
    return discussion.receive(message)
  }
  discussion.open()
  turnTexts.slice(0, 3).forEach((text, index) => discussion.turn(index + 1, text))
  discussion.propose()
  await groupRow(page).click()
  await page.locator('[data-delegation-item-open]').first().click(sync)
  const pane = page.locator('[data-delegation-item]')
  const box = pane.locator('[data-bot-item-composer-column]')
  await expect(box).toBeInViewport({ ratio: 1 })
  await expect(box).toContainText('Item #1')
  await expect(pane.locator('[data-delegation-participants]')).toBeInViewport({ ratio: 1 })
  await expect(pane.locator('[data-chain-step="reported"]')).toHaveCount(1, sync)
  const input = box.locator('[contenteditable="true"]')
  await input.click()
  await page.keyboard.type('Keep $10k back.')
  await page.keyboard.press('Enter')

  await expect(input).toHaveText('')
  const steered = pane.locator('[data-chain-step="steered"]')
  await expect(steered).toContainText(`${viewerName} steered the discussion`, sync)
  await expect(steered).toContainText('@Finance Keep $10k back.')
  await expect(steered.locator('img')).toHaveCount(1)
  await expect(pane.locator('[data-chain-step]').last()).toHaveAttribute(
    'data-chain-step',
    'nextTurn'
  )
  await expect(pane.locator('[data-delegation-ask]')).toHaveCount(0)
  expect(sent.map(({ body, mentions }) => [body, mentions])).toEqual([
    ['@Finance Keep $10k back.', [expect.objectContaining({ kind: 'bot', bot_id: 'bot_ava' })]]
  ])
  // The chat has it too, once, and its own composer was left alone.
  await expect(
    page.locator('[data-contact-message]', { hasText: '@Finance Keep $10k back.' })
  ).toHaveCount(1)
  await expect(page.locator('[data-native-chat-root] textarea').last()).toHaveValue('')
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
/** Signs in and turns the sidebar to its Groups page. */
async function signIn(...[app, page]: Parameters<typeof signInToPeopleCloud>): Promise<void> {
  await signInToPeopleCloud(app, page)
  await page.locator('#sidebar-page-tab-groups').click()
}
const groupRow = (page: Page) => page.locator(`[data-unified-group-row="${CONV_ID}"]`)

test.describe('a member who owns neither bot', () => {
  test.use({ viewer: CAL })

  test('sees one unread card, no thread, and no controls', async ({
    cloud,
    electronApp,
    sharedPage: page
  }) => {
    await signIn(electronApp, page)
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

  test('steers through the chat where the service keeps no comments', async ({
    cloud,
    electronApp,
    sharedPage: page
  }) => {
    await signIn(electronApp, page)
    await expect(groupRow(page)).toBeVisible(sync)
    await steerFromItem(page, cloud, 'Cal')
  })

  test('comments on an item whose bots listen to their owners alone', async ({
    cloud,
    electronApp,
    sharedPage: page
  }) => {
    cloud.state.conversations = cloud.state.conversations.map((conversation) => ({
      ...conversation,
      bot_members: conversation.bot_members?.map((bot) => ({ ...bot, mentionable_by: 'owner' }))
    }))
    await signIn(electronApp, page)
    await expect(groupRow(page)).toBeVisible(sync)
    const discussion = discussionStream(cloud, 7)
    cloud.state.onComment = (text) => discussion.comment(text, false)
    discussion.open()
    discussion.propose()
    await groupRow(page).click()
    await expect(page.locator('[data-discussion-number]')).toHaveText('#7', sync)
    await page.locator('[data-delegation-item-open]').click(sync)
    const pane = page.locator('[data-delegation-item]')
    await expect(pane.getByRole('heading', { name: `#7 ${TOPIC}` })).toBeVisible()
    await pane.locator('[data-bot-item-composer-column] [contenteditable="true"]').click()
    await page.keyboard.type('Mind the deadline')
    await page.keyboard.press('Enter')
    const comment = pane.locator('[data-chain-step="commented"]')
    await expect(comment).toContainText('Cal commented', sync)
    await expect(comment).toContainText('Mind the deadline')
    await expect(comment.locator('img')).toHaveCount(1)
    // It says something about the item and leaves the item itself as it was.
    await expect(pane).toContainText('Waiting for Ava and Ben to approve')
    await expect(page.locator('[data-contact-message]', { hasText: 'Mind the' })).toHaveCount(0)
  })

  test('reads what waits for approval, and may not approve it', async ({
    cloud,
    electronApp,
    sharedPage: page
  }) => {
    await signIn(electronApp, page)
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
  await signIn(electronApp, page)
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
  const square = await boxOf(card.locator('[data-testid="discussion-pair-avatar"]'))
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
  await signIn(electronApp, page)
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

test.describe('the items panel of a group', () => {
  const earlier = [
    makeRequest(1, 'Book the March 3 venue', {
      state: 'done',
      result_text: 'Booked until 10 pm.',
      settled_at: '2026-12-08T09:20:00.000000Z'
    }),
    makeRequest(2, 'Send the final guest list', { state: 'requested' })
  ]

  test('steers a discussion from the box docked under it', async ({
    cloud,
    electronApp,
    sharedPage: page
  }) => {
    await signIn(electronApp, page)
    await expect(groupRow(page)).toBeVisible(sync)
    const discussion = discussionStream(cloud, 3)
    const sent: string[] = []
    cloud.state.onComment = (text) => {
      sent.push(text)
      return discussion.comment(text, true)
    }
    discussion.open()
    turnTexts.slice(0, 3).forEach((text, index) => discussion.turn(index + 1, text))
    discussion.propose()
    await groupRow(page).click()
    await page.locator('[data-delegation-item-open]').click(sync)
    const pane = page.locator('[data-delegation-item]')
    const box = pane.locator('[data-bot-item-composer-column]')
    const ask = pane.locator('[data-delegation-ask="approval"]')
    await expect(ask).toBeInViewport({ ratio: 0.9 })
    await expect(box).toBeInViewport({ ratio: 1 })
    await expect(box).toContainText('Item #3')
    await expect(pane.locator('[data-delegation-participants]')).toBeInViewport({ ratio: 1 })
    const input = box.locator('[contenteditable="true"]')
    await input.click()
    await page.keyboard.type('Keep $10k back.')
    await page.keyboard.press('Enter')

    await expect(input).toHaveText('')
    const steered = pane.locator('[data-chain-step="steered"]')
    await expect(steered).toHaveCount(1, sync)
    await expect(steered).toContainText('Ava steered the discussion')
    await expect(steered).toContainText('Keep $10k back.')
    await expect(steered.locator('img')).toHaveCount(1)
    expect(sent).toEqual(['Keep $10k back.'])
    // Guidance decides nothing: the agreement still waits, and the chat got no message.
    await expect(ask.getByTitle('Approve', { exact: true })).toBeVisible()
    await expect(page.locator('[data-contact-message]', { hasText: '$10k' })).toHaveCount(0)
  })

  test('numbers its items and opens one on who did what', async ({
    cloud,
    electronApp,
    sharedPage: page
  }) => {
    cloud.state.delegations = earlier
    await signIn(electronApp, page)
    await expect(groupRow(page)).toBeVisible(sync)
    const discussion = discussionStream(cloud)
    cloud.state.onDiscussionControl = () => discussion.approve(AVA)
    discussion.say(ASK)
    discussion.open()
    turnTexts.slice(0, 2).forEach((text, index) => discussion.turn(index + 1, text))
    discussion.guide(STEER)
    discussion.turn(3, turnTexts[2]!)
    discussion.propose()
    await groupRow(page).click()

    const rows = page.locator('[data-delegation-panel-row]')
    const row = rows.filter({ hasText: TOPIC })
    await expect(row).toContainText('#3', sync)
    await expect(rows.filter({ hasText: 'guest list' })).toContainText('#2')
    const card = page.getByRole('group', { name: `Discussion: ${TOPIC}` })
    await expect(card).toContainText(`#3 ${TOPIC}`)
    const closed = page.locator('[data-delegation-panel-bucket="done"]')
    await expect(closed.locator('[data-delegation-panel-row]')).toContainText('#1')
    // Both bots take part as one square split between them, in the place of one face.
    const square = row.locator('[data-delegation-item-faces] [data-avatar-mosaic]')
    await expect(square).toHaveCount(1)
    await expect(square).toHaveAttribute('data-mosaic-grid', '2x1')
    await expect(square.locator('[data-mosaic-member="bot_ava"] img')).toBeVisible()
    await expect(square.locator('[data-mosaic-member="bot_ben"] img')).toBeVisible()

    await row.locator('[data-delegation-item-open]').click()
    const pane = page.locator('[data-delegation-item]')
    await expect(pane.getByRole('heading', { name: `#3 ${TOPIC}` })).toBeVisible()
    await expect(pane.locator('[data-delegation-item-status]')).toHaveText('Needs you')
    const steps = pane.locator('[data-chain-step]')
    const kinds = () =>
      steps.evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-chain-step')))
    const talked = ['opened', 'turn', 'turn', 'steered', 'turn', 'proposed', 'reported']
    // While it needs its owner, the proposal is the card that asks them, last, as in a bot's item.
    const before = talked.filter((kind) => kind !== 'proposed')
    await expect.poll(kinds, sync).toEqual([...before, 'awaitsApproval'])
    await expect(steps.nth(3)).toContainText('Ben steered the discussion')
    await expect(steps.nth(3)).toContainText('keep the launch event')
    await expect(steps.nth(6)).toHaveText('Waiting for Ben to approve')
    const ask = pane.locator('[data-delegation-ask="approval"]')
    await expect(ask).toBeInViewport({ ratio: 0.9 })
    await expect(ask).toContainText('Decision needed')
    await expect(ask).toContainText(PROPOSAL)
    await expect(ask).toContainText('Approve this agreement?')
    await expect(pane.locator('[data-discussion-actions]')).toHaveCount(0)
    // Everyone who did something is drawn, each with a picture of their own; Ava has not yet.
    const faces = pane.locator('[data-chain-step] img, [data-delegation-ask] img')
    expect(await faces.count()).toBe(8)
    expect(
      await faces.evaluateAll(
        (images) => new Set(images.map((image) => image.getAttribute('src'))).size
      )
    ).toBe(3)

    const composer = page.locator('[data-native-chat-root] textarea').last()
    await ask.getByTitle('Request changes', { exact: true }).click()
    await expect(composer).toHaveValue('@Finance ')
    await expect(composer).toBeFocused()
    await composer.fill('')
    await expect(pane.locator('[data-delegation-participants]')).toBeInViewport({ ratio: 1 })

    await ask.getByTitle('Approve', { exact: true }).click()
    await expect.poll(kinds, sync).toEqual([...talked, 'approved', 'awaitsApproval'])
    await expect(ask).toHaveCount(0)
    await expect(steps.nth(5)).toContainText(PROPOSAL)
    await expect(steps.nth(7)).toContainText('Ava approved')
    await expect(pane.locator('[data-discussion-actions]')).toHaveCount(1)

    discussion.approve(BEN)
    await expect
      .poll(kinds, sync)
      .toEqual([...talked, 'approved', 'approved', 'settled', 'reported'])
    await expect(steps.nth(8)).toContainText('Ben approved')
    await expect(steps.nth(9)).toContainText('Agreed · Confirmed by Ava and Ben')
    await expect(steps.last()).toContainText(CONFIRMED)
    await expect(pane.locator('[data-discussion-actions]')).toHaveCount(0)

    // The card left with its button; the item still has the keys.
    await page.keyboard.press('Escape')
    await expect(pane).toHaveCount(0)
    await expect(closed.locator('[data-delegation-panel-row]')).toHaveCount(2)
    await expect(row.locator('[data-delegation-item-open]')).toBeFocused()
  })
})
