// What a link is about, as one canonical key. A proposal, an open item and a second bot's suggestion
// are the same work only when the host can prove they are about the same thing, and this is the proof.
import { parseBotItemPrRef } from '../../../shared/bots/bot-item-reference'
import { isWebLink } from './goal-link'

export const targetKey = (...parts: readonly (string | null)[]): string => JSON.stringify(parts)

const CI_FAILURE = 'ci'
const RUNNER_TROUBLE = 'ci capacity'

const PARTS = 8

function partsOf(key: string): string[] {
  try {
    const parts: unknown = JSON.parse(key)
    return Array.isArray(parts) && parts.length <= PARTS
      ? parts.map((part: unknown) => (typeof part === 'string' ? part : ''))
      : []
  } catch {
    return []
  }
}

/** One run of a workflow, one attempt of it, or one job in it. */
export type CiRun = { repo: string; runId: string; attempt: string | null; jobId: string | null }

export function ciRunOfLink(link: string): CiRun | null {
  const [, repo, runId, attempt, jobId] =
    /^https:\/\/(?:www\.)?github\.com\/([\w.-]+\/[\w.-]+)\/actions\/runs\/(\d+)(?:\/attempts\/(\d+))?(?:\/job\/(\d+))?\/?(?:[?#].*)?$/i.exec(
      link
    ) ?? []
  return repo && runId
    ? { repo: repo.toLowerCase(), runId, attempt: attempt ?? null, jobId: jobId ?? null }
    : null
}

const pathOfRun = ({ runId, attempt, jobId }: CiRun): string =>
  `actions/runs/${runId}${attempt ? `/attempts/${attempt}` : ''}${jobId ? `/job/${jobId}` : ''}`

/** What a run's own address opens, whichever pull request or line of its log it was opened at. */
export const ciRunPage = (run: CiRun): string => targetKey('github', run.repo, pathOfRun(run))

/** The thing a link opens. Two addresses are one thing only where the site itself says so: GitHub takes
 *  a repository in any case and answers at www, and what follows a pull request's or issue's number is a
 *  page of it, as is a Linear issue's title. Any other link is its whole address, port and all. One that
 *  is no web page's, or that carries a credential, is about nothing. */
export function targetOfLink(link: string): string | null {
  if (!isWebLink(link)) {
    return null
  }
  const run = ciRunOfLink(link)
  if (run) {
    return ciRunPage(run)
  }
  const { protocol, host, pathname, search, hash, href } = new URL(link)
  const parts = pathname.split('/').slice(1)
  if (protocol === 'https:' && (host === 'github.com' || host === 'www.github.com')) {
    const [owner = '', repo = '', kind = '', number = ''] = parts
    const repository = `${owner}/${repo}`.toLowerCase()
    return ['pull', 'issues'].includes(kind) && /^\d+$/.test(number)
      ? targetKey('github', repository, kind, number)
      : targetKey('github', repository, `${parts.slice(2).join('/')}${search}${hash}`)
  }
  const [workspace = '', kind = '', issue = ''] = parts
  if (protocol === 'https:' && host === 'linear.app' && kind === 'issue' && issue) {
    return targetKey('linear issue', workspace, issue)
  }
  return targetKey('link', href)
}

/** The kinds of key a repository, a channel or a team has. Two pieces of work in one place are still two. */
const PLACES = new Set(['repo', 'slack', 'linear', 'group'])

/** The pages of a repository that are one thing each. Its lists, branches and front page are places. */
const GITHUB_PAGE =
  /^(?:commit|discussions|actions\/runs|blob|releases\/tag|security\/advisories)\/./

/** Whether a key names one thing rather than the place many things are in: a pull request, an issue, a
 *  failing test, a page. A site's front page is a place too. */
export function isOneThing(key: string | null): key is string {
  const [kind = '', ...rest] = key === null ? [] : partsOf(key)
  if (!kind || PLACES.has(kind)) {
    return false
  }
  if (kind === 'github') {
    return rest.length === 3 || GITHUB_PAGE.test(rest[1] ?? '')
  }
  if (kind === 'link') {
    const url = URL.canParse(rest[0] ?? '') ? new URL(rest[0]!) : null
    return url !== null && `${url.pathname}${url.search}${url.hash}` !== '/'
  }
  return true
}

/** The pull request or issue a key names, for asking GitHub how it stands. */
export function githubNumberOf(key: string | null): { repo: string; number: number } | null {
  const [kind, repo = '', page = '', number = ''] = key === null ? [] : partsOf(key)
  return kind === 'github' && (page === 'pull' || page === 'issues') && /^\d+$/.test(number)
    ? { repo, number: Number(number) }
    : null
}

/** The repository a key is in, when it says one. */
export function repoOfTarget(key: string): string | null {
  const [kind = '', repo = ''] = partsOf(key)
  return ['github', 'repo', CI_FAILURE, RUNNER_TROUBLE].includes(kind) && repo.includes('/')
    ? repo
    : null
}

/** "acme/api#12", or the address, as a person reads it. */
export function targetLabel(key: string): string {
  const numbered = githubNumberOf(key)
  if (numbered) {
    return `${numbered.repo}#${numbered.number}`
  }
  const [kind, ...rest] = partsOf(key)
  return kind === 'link' ? (rest[0] ?? '') : rest.filter(Boolean).join(' ')
}

const isRunPage = (key: string): boolean => {
  const [kind, , page = ''] = partsOf(key)
  return kind === 'github' && page.startsWith('actions/runs/')
}

/** Whether a key is a run's own address, whichever attempt of it that opens. Run again, it shows what the new
 *  attempt does, so by itself it never says that two readings of it are of one failure. */
export const isWholeRunPage = (key: string): boolean =>
  /^actions\/runs\/\d+$/.test(partsOf(key)[2] ?? '') && isRunPage(key)

/** What one piece of work is about, as a person reads it: a failing test by its name, and none of the
 *  runs that show it. */
export function targetLabels(keys: readonly string[]): string[] {
  const told = keys.some(isCiTarget) ? keys.filter((key) => !isRunPage(key)) : keys
  return told.map(targetLabel)
}

/** One failure, however many runs and jobs show it. */
export const ciFailureTarget = (failure: {
  repo: string
  branch: string
  workflow: string
  signature: string
}): string =>
  targetKey(CI_FAILURE, failure.repo, failure.branch, failure.workflow, failure.signature)

/** Runs of a workflow on one branch that GitHub itself says lost their runner, or never got one. */
export const runnerTroubleTarget = (about: {
  repo: string
  branch: string
  workflow: string
}): string => targetKey(RUNNER_TROUBLE, about.repo, about.branch, about.workflow)

/** Whether a key names what runs have in common, which holds only for as long as they keep coming. */
export const isCiTarget = (key: string | null): boolean =>
  key !== null && [CI_FAILURE, RUNNER_TROUBLE].includes(partsOf(key)[0] ?? '')

/** What an open item's link is about. */
export function targetOfItemLink({ kind, ref }: { kind: string; ref: string }): string | null {
  if (kind === 'pr') {
    const pr = parseBotItemPrRef(ref)
    return pr && targetKey('github', pr.repo.toLowerCase(), 'pull', String(pr.number))
  }
  return kind === 'url' ? targetOfLink(ref) : null
}
