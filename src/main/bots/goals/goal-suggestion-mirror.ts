// A Look around suggestion and the default goal's proposal for it are one thing shown twice: ending
// either ends the other. The proposal names its suggestion by id, so one that only reads the same is
// left alone.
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
  suggestion: { id: string; title: string; why: string; ask: string; link?: string }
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
          {
            suggestion: {
              id: suggestion.id,
              ...(suggestion.link ? { link: suggestion.link } : {})
            }
          }
        )
      }
    })()
  )
}

/** The owner started or dismissed a suggestion in Up next. */
export function settleProposalOfSuggestion(
  runtime: KnotportRuntimeService,
  botId: string,
  suggestionId: string,
  to: 'accepted' | 'declined'
): void {
  quietly(
    (async () => {
      const proposal = await runtime.goals.proposalOfSuggestion(botId, suggestionId)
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
  { botId, suggestionId }: Pick<StoredGoalProposal, 'botId' | 'suggestionId'>,
  response: GoalProposalResponse
): void {
  if (suggestionId === null) {
    return
  }
  const to = response === 'accept' || response === 'auto_draft_next' ? 'started' : 'dismissed'
  runtime.lookAround.update(botId, (state) => ({
    state: resolve(state, suggestionId, to, Date.now()).state,
    result: null
  }))
}
