import { it, expect, vi } from 'vitest'
import { DEFAULT_CHIEF_OF_STAFF_CONFIG } from '../../shared/bots/chief-of-staff-policy'
import { BOT_ITEM_DELIVERY_ACCEPT, botItemDeliveryAsk } from '../../shared/bots/bot-item-delivery'
import { BotItemsStore } from './bot-items-store'
import { buildBotPreamble, botRulesBlock } from './bot-preamble'
import { withBotRulesUpdate, botRulesKey } from './bot-turn-rules-update'

it.each(['guided', 'frontier-native'] as const)(
  'launches and updates Superagent with lifecycle rules under %s',
  (profile) => {
    const name = 'Superagent'
    const launch = buildBotPreamble({
      name,
      agent: 'codex',
      memory: null,
      soul: null,
      chiefOfStaff: DEFAULT_CHIEF_OF_STAFF_CONFIG,
      trustContext: { isOwner: true },
      harnessProfile: profile
    })
    expect(launch).toContain('cos overview')
    const held = botRulesKey({ name, block: '## Tools\n\nold\n\n## Rules\n\nold' })
    const update = withBotRulesUpdate(
      { name, block: botRulesBlock('codex', profile), held, recorded: held, rebuilt: false },
      held,
      null,
      vi.fn()
    )
    for (const text of [launch, update?.text]) {
      for (const rule of [
        'reuse an item or `bot item add --title <title>`',
        'planned',
        'in-progress',
        '--item <n>',
        'waiting --note',
        'needs-you --intent decision --comment --ask',
        'never Done or chat alone: unapproved push/PR/merge',
        'Start reversible local work unasked',
        'bot item deliver',
        '--supersedes <n>'
      ]) {
        expect(text).toContain(rule)
      }
    }
  }
)

it('tracks one numbered commitment through dispatch, external wait, decision and acceptance', () => {
  const store = BotItemsStore.open(':memory:')
  const actor = { kind: 'bot', botId: 'bot', chatId: 'home' } as const
  const owner = { kind: 'owner' } as const
  try {
    const { uid } = store.add(
      {
        ownerBotId: 'bot',
        chatId: 'home',
        source: { kind: 'home', title: null },
        title: 'Check release readiness',
        status: 'planned',
        links: []
      },
      actor
    )
    expect(store.getStatus(uid)).toBe('planned')
    store.linkStartedWorker(uid, 'ctx_release', actor)
    expect(store.getStatus(uid)).toBe('working')
    expect(store.links(uid)).toMatchObject([{ kind: 'dispatch', ref: 'ctx_release' }])
    store.set(uid, { status: 'waiting', note: 'CI completion wakes this chat' }, actor)
    expect(store.getStatus(uid)).toBe('waiting')
    store.set(uid, { status: 'working' }, actor)
    expect(store.get(uid)).toMatchObject({ status: 'working', waitEvent: null })
    store.set(
      uid,
      {
        status: 'needs_you',
        comment: 'Checks passed.',
        ask: {
          intent: 'decision',
          questions: [{ prompt: 'Prepare the release?', options: [{ label: 'Yes' }] }]
        }
      },
      actor
    )
    expect(store.getStatus(uid)).toBe('needs_you')
    store.ownerComment(uid, 'Yes', owner)
    expect(store.getStatus(uid)).toBe('working')
    store.set(uid, { status: 'needs_you', ask: botItemDeliveryAsk('Release notes ready.') }, actor)
    const question = store.get(uid)!.questionEvent!
    expect(store.getStatus(uid)).toBe('needs_you')
    store.ownerComment(uid, BOT_ITEM_DELIVERY_ACCEPT, owner, [], undefined, undefined, question)
    expect(store.get(uid)).toMatchObject({
      status: 'done',
      number: 1,
      title: 'Check release readiness'
    })
  } finally {
    store.dispose()
  }
})
