// What a proposal's work is on, exactly: one canonical key, so only proposals the host can prove to be
// about the same thing are ever brought as one. A label a person reads can't prove it. The same channel
// name is in many workspaces, and one channel holds many threads.
import type { BlastRadius, Goal, GoalActionKind } from '../../../shared/bots/bot-goals'
import type { StoredGoalProbe } from './goal-store-rows'

type Watched = Pick<StoredGoalProbe, 'adapter' | 'target'>
type Place = Extract<BlastRadius['where'], { kind: 'channel' }>

/** Slack's own ids, as its connector writes them: a channel's, or one thread's in it. Ids keep their
 *  case, which tells two of them apart. */
const SLACK_PLACE = /^(?:slack:[A-Z0-9]+:)?[CDG][A-Z0-9]+(?::\d+(?:\.\d+)?)?$/

const keyOf = (...parts: readonly (string | null)[]): string => JSON.stringify(parts)
const said = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')

/** What a source reads of a place: one thread of a channel, a team in one workspace, or null for all of
 *  it or where it doesn't say. Undefined when it reads another place. */
function partRead(
  { adapter, target }: Watched,
  { source, name }: Place
): string | null | undefined {
  if (adapter === 'connector_event') {
    const places = Array.isArray(target.in) ? target.in.map(said) : []
    return target.source === source && places.includes(name) ? null : undefined
  }
  if (adapter === 'slack_cursor' && source === 'slack' && said(target.channel) === name) {
    return said(target.thread) || null
  }
  if (adapter === 'linear_cursor' && source === 'linear' && said(target.team) === name) {
    const workspace = said(target.workspaceId)
    return workspace && workspace !== 'all' ? workspace : null
  }
  return undefined
}

function placeKey(watched: readonly Watched[], place: Place): string | null {
  if (place.source === 'group') {
    return keyOf('group', place.name)
  }
  const [part = null, ...others] = new Set(
    watched.map((source) => partRead(source, place)).filter((read) => read !== undefined)
  )
  // Read as a whole and in one thread, or in two workspaces, it could be either.
  if (others.length > 0) {
    return null
  }
  return place.source === 'slack'
    ? SLACK_PLACE.test(place.name)
      ? keyOf('slack', place.name, part)
      : null
    : // A team's key is its own in every workspace, so without one it names no team.
      part === null
      ? null
      : keyOf('linear', part, place.name)
}

/** The thing a link opens. Two addresses are one thing only where the site itself says so: GitHub takes
 *  a repository in any case and answers at www, and what follows a pull request's or issue's number is a
 *  page of it, as is a Linear issue's title. Any other link is its whole address, port and all. */
function linkKey(link: string): string | null {
  if (!URL.canParse(link)) {
    return null
  }
  const { protocol, host, pathname, search, hash, href } = new URL(link)
  const parts = pathname.split('/').slice(1)
  if (protocol === 'https:' && (host === 'github.com' || host === 'www.github.com')) {
    const [owner = '', repo = '', kind = '', number = ''] = parts
    const repository = `${owner}/${repo}`.toLowerCase()
    return ['pull', 'issues'].includes(kind) && /^\d+$/.test(number)
      ? keyOf('github', repository, kind, number)
      : keyOf('github', repository, `${parts.slice(2).join('/')}${search}${hash}`)
  }
  const [workspace = '', kind = '', issue = ''] = parts
  if (protocol === 'https:' && host === 'linear.app' && kind === 'issue' && issue) {
    return keyOf('linear issue', workspace, issue)
  }
  return keyOf('link', href)
}

/** The key, or null where the host can't tell: work it was not told the place of, a place it knows only
 *  by a name, or "this computer". Such a proposal is brought by itself. */
export function goalProposalScope(
  goal: Pick<Goal, 'scope'>,
  watched: readonly Watched[],
  proposal: {
    where: BlastRadius['where']
    actionKind: GoalActionKind
    target?: string
    /** What a look's suggestion links to; it has no place of its own. */
    link?: string
  }
): string | null {
  const { where, actionKind, target, link } = proposal
  if (link !== undefined) {
    return linkKey(link)
  }
  const { repos, places } = goal.scope
  // Unsaid, a place is certain only when the goal covers no other this kind of work could go to.
  const certain =
    Boolean(target?.trim()) ||
    repos.length + places.length === 1 ||
    (actionKind !== 'suggest' && actionKind !== 'local_action')
  if (!certain || where.kind === 'local') {
    return null
  }
  return where.kind === 'repo' ? keyOf('repo', where.repo.toLowerCase()) : placeKey(watched, where)
}
