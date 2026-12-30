// The owner's one answer to a proposal, wherever they give it: a card, a briefing or Up next. A yes is held
// to the same checks everywhere, before anything is written.
import { BotFailureError } from '../../../../shared/bots/bot-failure-copy'
import type { BotProposalRespondParams } from '../../../../shared/rpc-contract/bots-goals-params'
import { acceptanceOf } from '../../../bots/goals/goal-acceptance'
import type { GoalListedSuggestion } from '../../../bots/goals/goal-carried-suggestion'
import {
  carryOutAnswer,
  letGoOfEnded,
  settleMovingItems
} from '../../../bots/goals/goal-briefed-item'
import { settleProposalsOfItems } from '../../../bots/goals/goal-item-settlement'
import type { StoredGoalProposal } from '../../../bots/goals/goal-proposal-row'
import { runtimeGoals } from '../../../bots/goals/goals-runtime'
import { InvalidArgumentError, type RpcContext } from '../core'
import { goalOwner } from './bots-goals-caller'
import { goalView, proposalView } from './bots-goals-views'
import { heldBack } from './bots-items-proposal-yes'
import { ownerActor } from './bots-items-owner-person'

type Runtime = RpcContext['runtime']

const tell = (runtime: Runtime, botIds: Iterable<string>): void =>
  new Set(botIds).forEach((botId) => runtimeGoals(runtime).changed(botId))

async function read(runtime: Runtime, ids: readonly string[]): Promise<StoredGoalProposal[]> {
  const found = await Promise.all(ids.map((id) => runtime.goals.proposal(id)))
  return found.flatMap((proposal) => proposal ?? [])
}

/** What the items of these still owe comes first, and what their owner said on one that asks: an answer
 *  given there already counts. Returns the proposals as they stand then. */
export async function heardOnItems(
  runtime: Runtime,
  ids: readonly string[]
): Promise<StoredGoalProposal[]> {
  tell(runtime, await settleMovingItems(runtime, ids))
  const asking = (await read(runtime, ids)).flatMap(({ state, itemUid }) =>
    state === 'presented' && itemUid ? itemUid : []
  )
  if (asking.length > 0) {
    try {
      tell(runtime, await settleProposalsOfItems(runtime, asking))
    } catch (error) {
      // An answer that may be on one already is not passed over.
      console.warn('[goals] what was said on an item could not be read', error)
      throw new BotFailureError('proposalItemsUnread')
    }
  }
  return read(runtime, ids)
}

export async function answerProposal(
  params: BotProposalRespondParams & {
    /** Given in Up next, which lists what no card or item asks for yet, as it is listed there. */
    listed?: GoalListedSuggestion
  },
  context: RpcContext
) {
  const { runtime } = context
  const { bot, device } = goalOwner(context, params.botId)
  const by = ownerActor(context)
  const { proposalId, response, covers = [] } = params
  const heard = await heardOnItems(runtime, [proposalId, ...covers])
  const known =
    response === 'accept' || response === 'auto_draft_next'
      ? await acceptanceOf(
          runtime,
          heard.filter(({ id }) => id === proposalId),
          heard.filter(({ id }) => id !== proposalId)
        )
      : {}
  if (known instanceof BotFailureError) {
    throw known
  }
  const outcome = await runtime.goals.respond(
    bot.id,
    proposalId,
    response,
    { kind: 'owner', device },
    params.allowDrafts === true,
    Date.now(),
    {
      covers,
      by,
      rollupId: params.rollupId,
      confirmBeside: params.confirmBeside,
      ...(params.listed ? { listed: params.listed } : {}),
      ...known
    }
  )
  if (!outcome.ok) {
    if (outcome.unlike) {
      throw new BotFailureError('suggestionChanged')
    }
    throw heldBack(outcome) ?? new InvalidArgumentError(outcome.refusal)
  }
  if ('handled' in outcome) {
    tell(runtime, await letGoOfEnded(runtime, { ended: outcome.ended ?? [], kept: [] }))
    return { handled: true, proposal: proposalView(outcome.proposal, true), goal: null }
  }
  let started: boolean
  try {
    started = await carryOutAnswer(runtime, outcome, response, by)
  } finally {
    tell(
      runtime,
      [outcome.proposal, ...outcome.also].map(({ botId }) => botId)
    )
  }
  // Read again: a yes says whether its item is there, or still to be made.
  const proposal = (await runtime.goals.proposal(proposalId)) ?? outcome.proposal
  return {
    handled: !started,
    proposal: proposalView(proposal, true),
    goal: started && outcome.goal ? goalView(outcome.goal, Date.now()) : null
  }
}
