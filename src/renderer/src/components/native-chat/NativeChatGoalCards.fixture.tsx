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
import { MAX_NATIVE_CHAT_FONT_SIZE } from '../../../../shared/native-chat/settings/native-chat-appearance-settings'
import { cn } from '@/lib/class-names'
import {
  NATIVE_CHAT_APPEARANCE_ROOT_CLASS,
  nativeChatAppearanceStyle,
  nativeChatTranscriptOuterClass
} from './appearance/native-chat-appearance-style'
import { NativeChatMarkdown } from './markdown/NativeChatMarkdown'
import { NativeChatGoalConfirmCard } from './NativeChatGoalConfirmCard'
import { NativeChatGoalDigestCard, NativeChatGoalUrgentCard } from './NativeChatGoalDigestCard'
import { NativeChatGoalSuggestedCard } from './NativeChatGoalSuggestedCard'
import { NativeChatTranscriptColumn } from './NativeChatTranscriptColumn'

const redRun = sampleProposal({
  id: 'p-run',
  title: 'Fix the red Linux package check on main',
  why: 'The last three pushes failed the same way: https://github.com/acme/api/actions/runs/49880344561. https://github.com/acme/api/issues/15 describes it, and https://github.com/acme/api/pull/11 touched that step last.',
  blastRadius: {
    where: { kind: 'local' },
    reach: 'local_worktree',
    onAccept: 'bot_works_on_it',
    neverAutoMergesOrSends: true
  }
})
const startedProposal = sampleProposal({
  id: 'p2',
  title: 'Answer the export question',
  why: 'Asked in https://github.com/acme/api/issues/42 two days ago, and nobody has answered.',
  state: 'accepted',
  evidenceCount: 0
})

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
        'bots.proposals.list': { proposals: [flakyProposal, redRun, startedProposal] }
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

/** The digest where a chat puts it, under a reply: every line of it starts on the reply's edge. */
function Digest({ fontSize }: { fontSize?: number }): React.JSX.Element {
  const theme = document.documentElement.classList.contains('dark') ? 'dark' : 'light'
  return (
    <div
      className={NATIVE_CHAT_APPEARANCE_ROOT_CLASS}
      style={nativeChatAppearanceStyle({
        theme,
        ...(fontSize ? { nativeChatAppearance: { fontSize } } : {})
      })}
    >
      <div className={cn(nativeChatTranscriptOuterClass(false), 'pt-4 pb-4')}>
        <NativeChatTranscriptColumn>
          <NativeChatMarkdown
            content="Here is what your goals turned up since this morning. The first two need a yes from you."
            className="text-sm text-chat-foreground"
          />
          <NativeChatGoalDigestCard
            card={{
              botId: cos.id,
              digestId: 'd1',
              proposals: [redRun, flakyProposal, startedProposal].map(({ id, title }) => ({
                id,
                title
              })),
              handled: ['Rerun the failed nightly build'],
              handledCount: 1
            }}
            {...at}
          />
          <NativeChatGoalUrgentCard
            card={{ botId: cos.id, proposal: { id: flakyProposal.id, title: flakyProposal.title } }}
            {...at}
          />
        </NativeChatTranscriptColumn>
      </div>
    </div>
  )
}

export const digest = defineFixture({
  width: 720,
  setup: stub('open'),
  render: () => <Digest />
})
export const digestNarrow = defineFixture({
  width: 320,
  setup: stub('open'),
  render: () => <Digest />
})
export const digestLarge = defineFixture({
  width: 720,
  setup: stub('open'),
  render: () => <Digest fontSize={MAX_NATIVE_CHAT_FONT_SIZE} />
})
