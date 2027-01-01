// The goal store's calls the bots DB worker answers, and their async shape on the main side. Each
// call is one request, and each write is one transaction in the worker.
import type { GoalStore } from './goal-store'

export const GOAL_STORE_OPS = [
  'goal',
  'goals',
  'defaultGoal',
  'activeBots',
  'createGoal',
  'updateGoal',
  'probes',
  'activeProbes',
  'recordPoll',
  'failPoll',
  'recordFindings',
  'recordBotFinding',
  'clusterFindings',
  'listFindings',
  'pendingFindings',
  'goalIdsOfFindings',
  'markTriaged',
  'decay',
  'draftProposal',
  'startMark',
  'isApart',
  'activeWork',
  'askBeside',
  'besideWork',
  'keepProposalLinks',
  'proposalsWithTarget',
  'endTakenProposals',
  'endSettledProposals',
  'noteConflict',
  'proposal',
  'proposalEvidence',
  'listProposals',
  'readyForDigest',
  'proposalToDigest',
  'reserveProposal',
  'releaseProposal',
  'unfinishedPresentations',
  'proposalPresented',
  'resolveProposal',
  'completeProposal',
  'expireProposals',
  'urgentHistory',
  'respond',
  'startPrep',
  'prepIn',
  'proposalsOfItems',
  'askedOn',
  'itemsOfProposals',
  'proposalsWithStaleWorktree',
  'finishPrep',
  'failPrep',
  'clearWorktree',
  'rollupCandidates',
  'openRollup',
  'rollupBegun',
  'everRolledUp',
  'undeliveredRollups',
  'rollupDelivered',
  'briefedProposals',
  'briefedWaiting',
  'waitingInRollup',
  'briefedBots',
  'mirroringBots',
  'returnFromRollup',
  'takeUrgentCard',
  'snoozeProposal',
  'drawPlan',
  'planDelivered',
  'dropPlan',
  'readPlan',
  'confirmPlan',
  'owedItems',
  'movingProposals',
  'itemRetired',
  'itemStarted',
  'itemStartFailed',
  'startCovered',
  'startRefused',
  'keepItem',
  'itemRead',
  'beginRollupTriage',
  'endRollupTriage',
  'suggestGoal',
  'listSuggestions',
  'suggestion',
  'summary',
  'openProposalCounts',
  'dismissedSuggestionTitles',
  'confirmSuggestion',
  'dismissSuggestion',
  'owedFeedback',
  'feedbackConsolidated',
  'migrateDefaultGoal',
  'adoptSuggestions',
  'proposalOfSuggestion',
  'beginTriage',
  'endTriage',
  'triageRunsSince',
  'triageRecord',
  'closeAbandoned',
  'claimDigest',
  'unsentDigests',
  'botsWithUnsentDigests',
  'digestBegun',
  'digestDelivered',
  'autoHandled',
  'forgetBot'
] as const satisfies readonly (keyof GoalStore)[]

export type GoalStoreOp = (typeof GOAL_STORE_OPS)[number]

/** The store as the main side reaches it: every call answered by the worker. */
export type GoalStoreRemote = {
  [K in GoalStoreOp]: GoalStore[K] extends (...args: infer A) => infer R
    ? (...args: A) => Promise<R>
    : never
}

export function isGoalStoreOp(op: string): op is GoalStoreOp {
  return GOAL_STORE_OPS.some((entry) => entry === op)
}

/** Runs one call the client sent; `GoalStoreRemote` gives each op its own method's arguments. */
export function callGoalStoreOp(
  store: GoalStore,
  op: GoalStoreOp,
  args: readonly unknown[]
): unknown {
  const method: (...args: never[]) => unknown = store[op]
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the args crossed the worker boundary from a GoalStoreRemote call of this same op.
  return method.apply(store, args as never[])
}
