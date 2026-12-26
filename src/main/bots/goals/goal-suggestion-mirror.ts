// A Look around suggestion and the default goal's proposal for it are one thing shown twice: ending
// either ends the other.
import { suggestionTitleKey } from '../../../shared/bots/bot-look-around'
import type { GoalProposalResponse } from '../../../shared/bots/bot-goals'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import { resolve } from '../bot-look-around-state'
import { closeProposalItem } from './goal-proposal-item'
import { suggestionAsProposal } from './goal-look-around-migration'
import type { StoredGoalProposal } from './goal-proposal-row'

const quietly = (work: Promise<unknown>): void =>
  void work.catch((error: unknown) =>
    console.warn('[goals] a suggestion and its proposal could not be matched', error)
  )

/** Brings a look's suggestion to the bot's default goal, whose digest presents it. */
export function mirrorSuggestion(
  runtime: KnotportRuntimeService,
  botId: string,
  suggestion: { title: string; why: string; ask: string; link?: string }
): void {
  quietly(
    (async () => {
      const goal = await runtime.goals.defaultGoal(botId)
      if (goal?.status === 'active') {
        await runtime.goals.draftProposal(
          botId,
          {
            ...suggestionAsProposal(suggestion),
            goalId: goal.id,
            actionKind: 'suggest',
            urgency: 'digest',
            evidence: []
          },
          { look: true }
        )
      }
    })()
  )
}

/** The owner started or dismissed a suggestion in Up next. */
export function settleProposalOfSuggestion(
  runtime: KnotportRuntimeService,
  botId: string,
  title: string,
  to: 'accepted' | 'declined'
): void {
  quietly(
    (async () => {
      const proposal = await runtime.goals.proposalOfSuggestion(botId, title)
      if (!proposal || !(await runtime.goals.resolveProposal(proposal.id, to))) {
        return
      }
      // Started there, its ask is already in the owner's message box, so the item has done its job.
      await closeProposalItem(runtime, proposal, to === 'accepted' ? 'started' : 'declined')
    })()
  )
}

/** The owner answered the proposal: its suggestion leaves Up next the same way. */
export function settleSuggestionOfProposal(
  runtime: KnotportRuntimeService,
  proposal: Pick<StoredGoalProposal, 'botId' | 'title'>,
  response: GoalProposalResponse
): void {
  const key = suggestionTitleKey(proposal.title)
  runtime.lookAround.update(proposal.botId, (state) => {
    const open = state.suggestions.find(
      (entry) => entry.status === 'open' && suggestionTitleKey(entry.title) === key
    )
    return {
      state: open
        ? resolve(
            state,
            open.id,
            response === 'accept' || response === 'auto_draft_next' ? 'started' : 'dismissed',
            Date.now()
          ).state
        : state,
      result: null
    }
  })
}
