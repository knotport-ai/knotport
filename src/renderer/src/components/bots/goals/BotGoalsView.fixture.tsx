import { defineFixture } from '../../../component-fixtures/component-fixture'
import {
  BotPanelFrame,
  botPanelPage,
  fixtureCos as cos,
  fixtureSuggestion,
  stubBotPanel
} from '../../../component-fixtures/fixture-bot-panel'
import type { BotActivity } from '../../../../../shared/bots/bot-activity-model'
import { makeTestBotItem } from '../../../../../shared/bots/bot-item.test-fixture'
import { showBotPanelView } from '../use-bot-panel-memory'
import { goalsNow, sampleGoalResults, sampleGoals } from './bot-goals.test-fixture'

const activity: BotActivity = {
  workers: [],
  inProgress: [],
  completed: [],
  automations: [],
  waits: [],
  upNext: {
    state: { running: false, lastLookedAt: goalsNow - 40 * 60_000, seenAt: goalsNow },
    items: [
      fixtureSuggestion(
        's1',
        'Answer the review on #40167',
        'Two questions since yesterday. The PR is waiting on you.',
        'https://github.com/acme/widgets/pull/40167'
      )
    ]
  },
  goals: { active: 3, proposals: 1, newestProposalAt: goalsNow, suggestions: 1 }
}

function panel(
  view: 'items' | 'goals',
  results: Record<string, unknown>,
  shown: BotActivity = activity
): () => void {
  const stub = stubBotPanel(
    shown,
    cos,
    [],
    [
      makeTestBotItem(12, {
        owner: { botId: cos.id, name: cos.name },
        title: 'Fix the login redirect',
        status: 'done',
        closedAt: goalsNow - 60_000,
        lastActivityAt: goalsNow - 60_000
      })
    ],
    results
  )
  return () => {
    showBotPanelView(cos.id, view)
    stub()
  }
}

async function open(frame: HTMLElement, selector: string): Promise<void> {
  for (let tries = 0; tries < 50; tries++) {
    const found = frame.querySelector<HTMLElement>(selector)
    if (found) {
      found.click()
      await new Promise((done) => setTimeout(done, 150))
      return
    }
    await new Promise((done) => setTimeout(done, 40))
  }
}

export const goals = defineFixture({
  width: 340,
  store: botPanelPage(true, null),
  setup: panel('goals', sampleGoalResults),
  interact: (frame) => open(frame, '[data-bot-goal="g-ci"] [aria-expanded="false"]'),
  render: () => <BotPanelFrame />
})

/** What a goal may do, chosen in place. */
export const autonomy = defineFixture({
  width: 340,
  store: botPanelPage(true, null),
  setup: panel('goals', sampleGoalResults),
  interact: async (frame) => {
    await open(frame, '[data-bot-goal="g-ci"] [aria-expanded="false"]')
    const trigger = frame.querySelector<HTMLElement>(
      '[data-bot-goal="g-ci"] [aria-haspopup="menu"][aria-label^="What this goal may do"]'
    )
    trigger?.focus()
    trigger?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await new Promise((done) => setTimeout(done, 250))
  },
  render: () => <BotPanelFrame />
})

/** Items is on, with a proposal its owner has not seen. */
export const items = defineFixture({
  width: 340,
  store: botPanelPage(true, null),
  setup: panel('items', sampleGoalResults, {
    ...activity,
    goals: { active: 3, proposals: 2, newestProposalAt: goalsNow + 1, suggestions: 1 }
  }),
  render: () => <BotPanelFrame />
})

export const narrow = defineFixture({
  width: 250,
  store: { ...botPanelPage(true, null), rightSidebarWidth: 250 },
  setup: panel('goals', sampleGoalResults),
  interact: (frame) => open(frame, '[data-bot-goal="g-ci"] [aria-expanded="false"]'),
  render: () => <BotPanelFrame />
})

export const empty = defineFixture({
  width: 340,
  store: botPanelPage(true, null),
  setup: panel('goals', {
    'bots.goals.list': { ...sampleGoals, goals: [sampleGoals.goals[0]], suggestions: [] },
    'bots.goals.show': { goal: sampleGoals.goals[0], probes: [], proposals: [] }
  }),
  render: () => <BotPanelFrame />
})
