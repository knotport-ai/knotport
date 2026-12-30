// A Look around suggestion and the default goal's proposal for it are one thing shown twice: ending
// either ends the other. The proposal names its suggestion by id, so one that only reads the same is
// left alone.
import type { GoalProposalResponse } from '../../../shared/bots/bot-goals'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import { besideNewFailure, type StoredSuggestion } from '../bot-look-around-state'
import { resolve, standsFor } from '../bot-look-around-suggest'
import { declineProposalItem } from './goal-proposal-item'
import { suggestionAsProposal } from './goal-look-around-migration'
import type { StoredGoalProposal } from './goal-proposal-row'
import type { GoalDraftFacts } from './goal-proposals'
import type { Sighting } from './goal-same-work'

const UNMATCHED = '[goals] a suggestion and its proposal could not be matched'
const quietly = (work: Promise<unknown>): void =>
  void work.catch((error: unknown) => console.warn(UNMATCHED, error))

/** Takes a suggestion off Up next that something else already covers. Its owner passed on nothing, so it
 *  is not one they dismissed. */
export function suggestionCovered(
  runtime: KnotportRuntimeService,
  { botId, suggestionId }: Pick<StoredGoalProposal, 'botId' | 'suggestionId'>
): void {
  if (suggestionId !== null) {
    runtime.lookAround.update(botId, (state) => ({
      state: resolve(state, suggestionId, 'replaced', Date.now()).state,
      result: null
    }))
  }
}

/** Names the proposal that stands for a suggestion, so its owner's Start says which one it means, and what
 *  that one was about when it was made for it. */
export function suggestionStoodFor(
  runtime: KnotportRuntimeService,
  botId: string,
  suggestionId: string,
  proposalId: string,
  sighting?: Sighting
): void {
  runtime.lookAround.update(botId, (state) => ({
    state: standsFor(state, suggestionId, proposalId, sighting),
    result: null
  }))
}

const mirroring = new Map<string, Promise<void>>()

/** Settles once a suggestion's proposal is there, or can't be. */
export const suggestionMirrored = (suggestionId: string): Promise<void> =>
  mirroring.get(suggestionId) ?? Promise.resolve()

/** Brings a look's suggestion to the bot's default goal, whose digest presents it. `replaces`: the
 *  suggestion it was listed as before, in other words. */
export function mirrorSuggestion(
  runtime: KnotportRuntimeService,
  botId: string,
  suggestion: Pick<StoredSuggestion, 'id' | 'title' | 'why' | 'ask' | 'link' | 'workKind'>,
  facts: GoalDraftFacts = {},
  replaces?: string
): Promise<void> {
  const { id } = suggestion
  const work = mirror(runtime, botId, suggestion, facts, replaces)
    .catch((error: unknown) => console.warn(UNMATCHED, error))
    .finally(() => mirroring.delete(id))
  mirroring.set(id, work)
  return work
}

async function mirror(
  runtime: KnotportRuntimeService,
  botId: string,
  suggestion: Parameters<typeof mirrorSuggestion>[2],
  facts: GoalDraftFacts,
  replaces: string | undefined
): Promise<void> {
  const goal = await runtime.goals.defaultGoal(botId)
  if (goal?.status !== 'active') {
    return
  }
  const outcome = await runtime.goals.draftProposal(
    botId,
    {
      ...suggestionAsProposal(suggestion),
      goalId: goal.id,
      actionKind: 'suggest',
      urgency: 'digest',
      evidence: []
    },
    {
      ...facts,
      suggestion: {
        id: suggestion.id,
        ...(suggestion.link ? { link: suggestion.link } : {}),
        ...(replaces ? { replaces } : {})
      }
    }
  )
  if (outcome.ok) {
    const { id, scopeKey, seenAt } = outcome.proposal
    suggestionStoodFor(runtime, botId, suggestion.id, id, { scopeKey, seenAt })
  } else if (outcome.taken) {
    // The same thing was brought in the same moment, by another bot or in the words it had before.
    suggestionCovered(runtime, { botId, suggestionId: suggestion.id })
  }
}

/** Of the suggestions a look found another failure beside, the ones whose proposal nobody answered or ended.
 *  Where that can't be read none is named: the look replaces them as any does, and each proposal still waits. */
export async function stillProposedBeside(
  runtime: KnotportRuntimeService,
  botId: string,
  sessionId: string
): Promise<ReadonlySet<string>> {
  const beside = besideNewFailure(runtime.lookAround.get(botId), sessionId)
  try {
    const proposals = await Promise.all(
      beside.map(({ id }) => runtime.goals.proposalOfSuggestion(botId, id))
    )
    return new Set(proposals.flatMap((proposal) => proposal?.suggestionId ?? []))
  } catch (error) {
    console.warn(UNMATCHED, error)
    return new Set()
  }
}

/** The owner dismissed a suggestion in Up next, so the proposal that mirrors it is passed on too. */
export function declineProposalOfSuggestion(
  runtime: KnotportRuntimeService,
  botId: string,
  suggestionId: string
): void {
  quietly(
    (async () => {
      const proposal = await runtime.goals.proposalOfSuggestion(botId, suggestionId)
      if (proposal && (await runtime.goals.resolveProposal(proposal.id, 'declined'))) {
        await declineProposalItem(runtime, proposal)
      }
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
