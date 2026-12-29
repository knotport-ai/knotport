import { defineFixture } from '../../../component-fixtures/component-fixture'
import { stubBots } from '../../../component-fixtures/fixture-bots'
import type { GoalProposalView } from '../../../../../shared/bots/bot-goal-views'
import { goalsNow, sampleGoals } from '../../bots/goals/bot-goals.test-fixture'
import { NativeChatDisclosureContext } from '../messages/disclosure/native-chat-disclosure-store'
import { NativeChatGoalPlanCard } from './NativeChatGoalPlanCard'
import { NativeChatGoalRollupCard } from './NativeChatGoalRollupCard'
import { planAs, planCard, rollupBots, rollupCard, standingIn } from './goal-rollup.test-fixture'

const stub =
  (
    changes: Record<string, Partial<GoalProposalView>> = {},
    plan = planAs('waiting')
  ): (() => void) =>
  () =>
    stubBots(rollupBots, undefined, {
      results: {
        'bots.goals.list': sampleGoals,
        'bots.proposals.list': { proposals: standingIn(changes) },
        'bots.proposals.plan': { plan }
      }
    })

const at = { timestamp: null, fallback: 'Morning briefing' }
/** The chat's own text sits this far in, so the surface has its room to reach past it. */
const Chat = ({ children }: { children: React.ReactNode }): React.JSX.Element => (
  <div className="bg-chat-canvas p-6 [--chat-card-bleed:15px]">{children}</div>
)

export const morning = defineFixture({
  width: 720,
  setup: stub(),
  render: () => (
    <Chat>
      <NativeChatGoalRollupCard card={rollupCard} {...at} />
    </Chat>
  )
})

const everythingOpen = {
  read: (key: string) => !key.includes(':shown:') || key.endsWith(':typo'),
  write: () => {},
  toolRunMeasurements: new Map()
}

export const answered = defineFixture({
  width: 720,
  setup: stub({
    reply: { state: 'accepted', itemUid: 'item-reply' },
    retry: { state: 'withdrawn' },
    'retry-release': { state: 'accepted', itemUid: 'item-retry' },
    notes: { snoozedUntil: goalsNow + 15 * 3_600_000 },
    guide: { state: 'declined' },
    rerun: { state: 'expired' }
  }),
  render: () => (
    <NativeChatDisclosureContext value={everythingOpen}>
      <Chat>
        <NativeChatGoalRollupCard
          card={{
            ...rollupCard,
            waiting: 2,
            handled: ['Closed a stale branch in acme/api'],
            handledCount: 1
          }}
          {...at}
        />
      </Chat>
    </NativeChatDisclosureContext>
  )
})

export const urgent = defineFixture({
  width: 720,
  setup: stub(),
  render: () => (
    <Chat>
      <NativeChatGoalRollupCard
        card={{
          ...rollupCard,
          briefing: 'urgent',
          summary: undefined,
          rows: rollupCard.rows.slice(1, 2),
          more: [],
          filtered: []
        }}
        {...at}
      />
    </Chat>
  )
})

export const narrow = defineFixture({
  width: 380,
  setup: stub(),
  render: () => (
    <Chat>
      <NativeChatGoalRollupCard card={rollupCard} {...at} />
    </Chat>
  )
})

export const plan = defineFixture({
  width: 720,
  setup: stub(),
  render: () => (
    <Chat>
      <NativeChatGoalPlanCard card={planCard} {...at} />
    </Chat>
  )
})

const confirmed: Record<string, Partial<GoalProposalView>> = {
  reply: { state: 'accepted', itemUid: 'item-reply' },
  retry: { state: 'accepted', itemUid: 'item-retry', start: 'starting' },
  guide: { state: 'accepted', itemUid: 'item-guide', start: 'failed' },
  slow: { state: 'declined' },
  notes: { snoozedUntil: planCard.snoozeUntil }
}

export const planConfirmed = defineFixture({
  width: 720,
  setup: stub(confirmed, planAs('confirmed', confirmed)),
  render: () => (
    <Chat>
      <NativeChatGoalPlanCard card={planCard} {...at} />
    </Chat>
  )
})

export const planChanged = defineFixture({
  width: 720,
  setup: stub(
    {},
    planAs(
      'changed',
      { reply: { state: 'declined' } },
      { reply: 'settled', slow: 'archived', notes: 'changed' }
    )
  ),
  render: () => (
    <Chat>
      <NativeChatGoalPlanCard card={planCard} {...at} />
    </Chat>
  )
})
