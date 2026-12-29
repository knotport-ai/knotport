import { defineFixture } from '../../../component-fixtures/component-fixture'
import { stubBots } from '../../../component-fixtures/fixture-bots'
import { fixtureCos as cos } from '../../../component-fixtures/fixture-bot-panel'
import { BotGoalAutonomyMenu } from './BotGoalAutonomyMenu'
import { BotProposalCard } from './BotProposalCard'
import { BotRawFindingsSheet } from './BotRawFindingsSheet'
import {
  ciGoal,
  flakyProposal,
  goalsNow,
  newGoal,
  sampleGoalResults,
  sampleProposal
} from './bot-goals.test-fixture'

const stub = (): void => stubBots([cos], undefined, { results: sampleGoalResults })
const ignore = (): void => {}

const settle = (): Promise<void> => new Promise((done) => setTimeout(done, 250))

export const autonomyMenu = defineFixture({
  width: 340,
  setup: stub,
  render: () => (
    <div className="flex h-[260px] items-start justify-end gap-2 bg-sidebar p-3">
      <BotGoalAutonomyMenu goal={newGoal} onChange={ignore} />
      <BotGoalAutonomyMenu goal={ciGoal} onChange={ignore} />
    </div>
  ),
  interact: async (frame) => {
    const triggers = frame.querySelectorAll('button')
    triggers[1]?.focus()
    triggers[1]?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await settle()
  }
})

/** Raising it says what that allows, in the same menu. */
export const autonomyRaise = defineFixture({
  width: 340,
  setup: stub,
  render: () => (
    <div className="flex h-[360px] items-start justify-end bg-sidebar p-3">
      <BotGoalAutonomyMenu goal={ciGoal} onChange={ignore} initialRaise="auto_safe" />
    </div>
  )
})

export const proposals = defineFixture({
  width: 340,
  setup: stub,
  render: () => (
    <div className="divide-y divide-border bg-sidebar p-3">
      <BotProposalCard bot={cos} proposal={flakyProposal} autonomy="observe" now={goalsNow} />
      <BotProposalCard
        bot={cos}
        proposal={sampleProposal({
          id: 'ready',
          title: 'Reply to the export question in #support',
          why: 'Asked yesterday, and nobody has answered.',
          prepState: 'ready',
          evidenceCount: 1,
          blastRadius: {
            where: { kind: 'channel', source: 'slack', name: '#support' },
            reach: 'external_on_approval',
            onAccept: 'reply_ready_for_review',
            neverAutoMergesOrSends: true
          }
        })}
        autonomy="prep"
        now={goalsNow}
      />
      <BotProposalCard
        bot={cos}
        proposal={sampleProposal({ id: 'passed', title: 'Bump the lint rules', state: 'declined' })}
        autonomy="prep"
        now={goalsNow}
      />
    </div>
  ),
  interact: async (frame) => {
    frame.querySelector<HTMLElement>('[aria-expanded="false"]')?.click()
    await settle()
  }
})

const openMore = async (frame: HTMLElement): Promise<void> => {
  const more = frame.querySelector<HTMLElement>('[aria-haspopup="menu"]')
  more?.focus()
  more?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  await settle()
}

/** The two answers behind ···, each saying what it changes. */
export const proposalMore = defineFixture({
  width: 340,
  setup: stub,
  render: () => (
    <div className="h-[290px] bg-sidebar p-3">
      <BotProposalCard bot={cos} proposal={flakyProposal} autonomy="observe" now={goalsNow} />
    </div>
  ),
  interact: openMore
})

/** A goal that only watches asks before it may prepare drafts. */
export const proposalConfirm = defineFixture({
  width: 340,
  setup: stub,
  render: () => (
    <div className="bg-sidebar p-3">
      <BotProposalCard bot={cos} proposal={flakyProposal} autonomy="observe" now={goalsNow} />
    </div>
  ),
  interact: async (frame) => {
    await openMore(frame)
    document.querySelector<HTMLElement>('[role="menuitem"]')?.click()
    await settle()
  }
})

export const rawSignals = defineFixture({
  width: 480,
  setup: stub,
  render: () => (
    <div className="h-[420px]">
      <BotRawFindingsSheet bot={cos} goal={ciGoal} now={goalsNow} open onOpenChange={ignore} />
    </div>
  )
})
