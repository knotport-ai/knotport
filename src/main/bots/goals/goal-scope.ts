// What a new goal covers: what its draft asked for and every place its sources read, so a proposal
// can point back at where its findings came from.
import type { GoalDraft, GoalScope } from '../../../shared/bots/bot-goals'
import type { GoalProbeInput } from '../../../shared/bots/bot-goal-probes'

const REPO_NAME = /^[a-z0-9._-]+\/[a-z0-9._-]+$/

const textOf = (value: unknown): string[] =>
  typeof value === 'string' && value.trim() ? [value.trim()] : []

function covered(
  probe: Pick<GoalProbeInput, 'adapter' | 'target'>,
  repoAt: (path: string) => string | null
): Pick<GoalScope, 'repos' | 'places'> {
  const { target } = probe
  const place = (source: GoalScope['places'][number]['source'], id: unknown) => ({
    repos: [],
    places: textOf(id).map((entry) => ({ source, id: entry }))
  })
  switch (probe.adapter) {
    case 'github_poll':
      return { repos: textOf(target.repo), places: [] }
    case 'slack_cursor':
      return place('slack', target.channel)
    case 'linear_cursor':
      return place('linear', target.team)
    case 'group_chat':
      return place('group', target.groupId)
    case 'local_git': {
      const repo = textOf(target.path).flatMap((path) => repoAt(path) ?? [])
      return { repos: repo, places: [] }
    }
    case 'connector_event': {
      const within = (Array.isArray(target.in) ? target.in : []).flatMap(textOf)
      const { source } = target
      return source === 'slack' || source === 'linear'
        ? { repos: [], places: within.map((id) => ({ source, id })) }
        : { repos: within, places: [] }
    }
    case 'items':
      return { repos: [], places: [] }
  }
}

/** `repoAt` names the GitHub repository checked out at a path, or null. */
export function goalScopeOf(
  draft: Pick<GoalDraft, 'scope' | 'probes'>,
  repoAt: (path: string) => string | null
): GoalScope {
  const parts = [
    { repos: draft.scope?.repos ?? [], places: draft.scope?.places ?? [] },
    ...draft.probes.map((probe) => covered(probe, repoAt))
  ]
  const repos = parts.flatMap((part) => part.repos.map((repo) => repo.toLowerCase()))
  const places = new Map(
    parts.flatMap((part) => part.places.map((entry) => [`${entry.source}\n${entry.id}`, entry]))
  )
  return {
    repos: [...new Set(repos)].filter((repo) => REPO_NAME.test(repo)),
    places: [...places.values()],
    worktree: 'isolated'
  }
}
