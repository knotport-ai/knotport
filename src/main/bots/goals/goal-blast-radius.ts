// Where a proposal's work would land, said by the host from the goal's own scope and later from the
// worktree that was really used. Nothing a model writes reaches it.
import {
  GOAL_PREPARED_ACTION_KINDS,
  type BlastRadius,
  type BlastRadiusOnAccept,
  type Goal,
  type GoalActionKind
} from '../../../shared/bots/bot-goals'

const ON_ACCEPT: Record<GoalActionKind, BlastRadiusOnAccept> = {
  suggest: 'bot_works_on_it',
  draft_pr: 'draft_pr_ready_for_review',
  doc_patch: 'patch_ready_for_review',
  reply_draft: 'reply_ready_for_review',
  local_action: 'local_change'
}

const REACH: Record<GoalActionKind, BlastRadius['reach']> = {
  suggest: 'external_on_approval',
  draft_pr: 'draft_external',
  doc_patch: 'local_worktree',
  reply_draft: 'external_on_approval',
  local_action: 'local_worktree'
}

export type BlastRadiusOutcome =
  | { ok: true; blastRadius: BlastRadius }
  | { ok: false; refusal: string }

const outside = (what: string): BlastRadiusOutcome => ({
  ok: false,
  refusal: `This goal does not cover ${what}. Propose it as a plain suggestion (--action suggest) instead.`
})

/** `target` is where the proposal says its work goes: a repository, or a place by id. Only one the
 *  goal's owner confirmed is taken. */
export function goalBlastRadius(
  goal: Pick<Goal, 'scope'>,
  actionKind: GoalActionKind,
  target?: string
): BlastRadiusOutcome {
  const { repos, places } = goal.scope
  const named = target?.trim()
  const place = named ? places.find((entry) => entry.id === named) : undefined
  const repo = named ? repos.find((entry) => entry === named.toLowerCase()) : undefined
  if (named && !place && !repo) {
    return outside(named)
  }
  const touchesCode = actionKind === 'draft_pr' || actionKind === 'doc_patch'
  if (touchesCode && place) {
    return outside(`code changes in ${place.id}`)
  }
  if (touchesCode && !repo && repos.length !== 1) {
    return repos.length === 0
      ? outside('any repository')
      : { ok: false, refusal: 'Name the repository with --target: this goal covers several.' }
  }
  if (actionKind === 'reply_draft' && !place && places.length !== 1) {
    return places.length === 0
      ? outside('any conversation')
      : { ok: false, refusal: 'Name the conversation with --target: this goal covers several.' }
  }
  const at = place ?? (actionKind === 'reply_draft' ? places[0] : undefined)
  const inRepo = repo ?? (repos.length === 1 && !at ? repos[0] : undefined)
  return {
    ok: true,
    blastRadius: {
      where: at
        ? { kind: 'channel', source: at.source, name: at.id }
        : inRepo
          ? { kind: 'repo', repo: inRepo }
          : { kind: 'local' },
      reach: REACH[actionKind],
      onAccept: ON_ACCEPT[actionKind],
      neverAutoMergesOrSends: true
    }
  }
}

/** Once a draft exists, the branch it is really on replaces the plan. */
export function preparedBlastRadius(
  planned: BlastRadius,
  actual: { branch: string; draftOpened: boolean }
): BlastRadius {
  return {
    ...planned,
    where:
      planned.where.kind === 'repo' ? { ...planned.where, branch: actual.branch } : planned.where,
    reach: actual.draftOpened
      ? 'draft_external'
      : planned.reach === 'draft_external'
        ? 'local_worktree'
        : planned.reach
  }
}

export const goalActionIsPrepared = (actionKind: GoalActionKind): boolean =>
  GOAL_PREPARED_ACTION_KINDS.has(actionKind)
