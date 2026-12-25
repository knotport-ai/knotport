import { defineFixture } from '../../component-fixtures/component-fixture'
import { stubBots } from '../../component-fixtures/fixture-bots'
import { fixtureCos as cos } from '../../component-fixtures/fixture-bot-panel'
import {
  flakyProposal,
  sampleGoalResults,
  sampleGoals,
  sampleProposal,
  sampleSuggestion
} from '../bots/goals/bot-goals.test-fixture'
import type { GoalSuggestion } from '../../../../shared/bots/bot-goals'
import { NativeChatGoalConfirmCard } from './NativeChatGoalConfirmCard'
import { NativeChatGoalDigestCard, NativeChatGoalUrgentCard } from './NativeChatGoalDigestCard'
import { NativeChatGoalSuggestedCard } from './NativeChatGoalSuggestedCard'

const stub =
  (state: GoalSuggestion['state']): (() => void) =>
  () =>
    stubBots([cos], undefined, {
      results: {
        ...sampleGoalResults,
        'bots.goals.list': {
          ...sampleGoals,
          named: [sampleSuggestion({ id: 's', title: 'Triage new issues', state })]
        },
        'bots.proposals.list': {
          proposals: [
            flakyProposal,
            sampleProposal({ id: 'p2', title: 'Answer the export question', state: 'accepted' })
          ]
        }
      }
    })

const at = { timestamp: null, fallback: 'From your goals' }
const suggested = {
  botId: cos.id,
  suggestionId: 's',
  title: 'Triage new issues in the API project'
}

function Suggested(): React.JSX.Element {
  return (
    <div className="flex flex-col gap-3 p-4">
      <NativeChatGoalConfirmCard card={suggested} {...at} />
      <NativeChatGoalSuggestedCard
        card={{ ...suggested, preview: 'Would have flagged 3 issues with no owner since Monday.' }}
        {...at}
      />
    </div>
  )
}

export const waiting = defineFixture({
  width: 640,
  setup: stub('open'),
  render: () => <Suggested />
})
export const enabled = defineFixture({
  width: 640,
  setup: stub('enabled'),
  render: () => <Suggested />
})

export const digest = defineFixture({
  width: 640,
  setup: stub('open'),
  render: () => (
    <div className="flex flex-col gap-3 p-4">
      <NativeChatGoalDigestCard
        card={{
          botId: cos.id,
          digestId: 'd1',
          proposals: [
            { id: flakyProposal.id, title: flakyProposal.title },
            { id: 'p2', title: 'Answer the export question' }
          ],
          handled: ['Rerun the failed nightly build'],
          handledCount: 1
        }}
        {...at}
      />
      <NativeChatGoalUrgentCard
        card={{ botId: cos.id, proposal: { id: flakyProposal.id, title: flakyProposal.title } }}
        {...at}
      />
    </div>
  )
})
