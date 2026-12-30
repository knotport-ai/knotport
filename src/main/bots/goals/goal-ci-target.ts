// What a GitHub Actions run is about. Every run and job has its own address, so one broken test shows up
// under many. Two runs are one failure only when GitHub names the tests that failed in each, and they are
// the same tests, in the same workflow, on the same branch. A run that says less, or could not be read,
// stays its own address: two of those may look alike, and are never taken for one.
import { stripAnsiEscapeSequences } from '../../../shared/terminal/protocol/escape/ansi-escape-sequences'
import { ghExecFileAsync } from '../../git/command-runner/hosted-cli/gh-exec-file'
import { twoFailures, type Sighting } from './goal-same-work'
import {
  ciFailureTarget,
  ciRunOfLink,
  ciRunPage,
  isCiTarget,
  runnerTroubleTarget,
  type CiRun
} from './goal-target'

const READ_TIMEOUT_MS = 20_000
/** With more jobs or tests than this failing, the run is broken as a whole. */
const MAX_JOBS = 8
const MAX_TESTS = 5
/** A page of annotations this long may go on. */
const ANNOTATIONS = 100
/** As many jobs as one page of a run's has. */
const JOBS = 100
const KEPT_READS = 200
/** Runs are run again, and jobs in them, so what one said is asked again: soon where it said nothing. */
const KNOWN_FOR_MS = 30 * 60 * 1000
const UNKNOWN_FOR_MS = 10 * 60 * 1000

/** The failure a run shows, and when it did: a run's own time, however late or often it is cited. */
export type CiSighting = { key: string; at: number }
export type CiSightings = Readonly<Record<string, CiSighting>>

type Json = Record<string, unknown>
const isRecord = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const said = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')
const records = (value: unknown): Json[] => (Array.isArray(value) ? value.filter(isRecord) : [])

const failed = ({ conclusion }: Json): boolean =>
  ['failure', 'timed_out'].includes(said(conclusion).toLowerCase())

/** How long it took, as a runner puts it after a test's name: "(12 ms)", "[1.25s]". */
const TOOK =
  /\s*(?:\((?:\d+(?:\.\d+)?\s?ms|\d+\.\d+\s?s)\)|\[(?:\d+(?:\.\d+)?\s?ms|\d+\.\d+\s?s)\])$/

/** A test's name without what differs each time it fails. A number anywhere else is part of the name: of
 *  "retries after 1s" and "retries after 5s" only one may be broken. */
const steadyTitle = (title: string): string =>
  stripAnsiEscapeSequences(title).replace(/\s+/g, ' ').trim().replace(TOOK, '')

const failures = (annotations: unknown): Json[] =>
  records(annotations).filter(({ annotation_level: level }) => said(level) === 'failure')

/** A file tests are in, by its name or its folder. */
const TEST_FILE =
  /(?:^|\/)(?:__tests__|tests?|specs?|e2e)\/|[._-](?:test|spec|e2e)s?\.[\w.]+$|(?:^|\/)test_[^/]+\.py$/i

const IN_SUITES = / (?:>|\u203a) (?=\S)/

/** How a test runner names a test: the suites it is in and then itself, or a Python or Go test by its own
 *  name. A linter or a compiler names a rule, on test files as on any other, and a rule that failed twice in
 *  one file is two mistakes. */
const isTestName = (path: string, title: string): boolean =>
  IN_SUITES.test(title) ||
  (/\.py$/i.test(path) && /(?:^|[.:/])test_\w+/.test(title)) ||
  (/_test\.go$/i.test(path) && /^Test[A-Z_]\w*(?:\/\S.*)?$/.test(title))

/** The test an annotation names, or null when it names none beyond doubt. What a test failed in may be another
 *  file than its own, which its title then begins with. */
function testOf({ path: file, title: name }: Json): string | null {
  const [path, title] = [said(file), steadyTitle(said(name))]
  const inTests = TEST_FILE.test(path) || TEST_FILE.test(title.split(IN_SUITES)[0] ?? '')
  return path && inTests && isTestName(path, title) ? `${path} ${title}` : null
}

/** The tests a job's annotations name. */
export const failedTests = (annotations: unknown): string[] =>
  [...new Set(failures(annotations).flatMap((entry) => testOf(entry) ?? []))].toSorted()

/** GitHub's own words for a job whose runner went away, or never came. */
const RUNNER_LOST =
  /\brunner\b[^.]*\blost communication with the server\b|\brunner has received a shutdown signal\b|\bnot acquired by runner\b|\bno runner matching the specified labels\b/i

/** What every failed step says: only how it ended. */
const STEP_ENDED = /^Process completed with exit code (\d+)\.?$/i
/** How a step ends that was stopped from outside: interrupted, killed or told to stop. */
const STOPPED = new Set(['130', '137', '143'])
const STOPPED_BY_RUNNER = /^The operation was cancell?ed\.?$/i

/** Why a job failed, where all that GitHub says of it says one thing. */
type Cause = { tests: readonly string[] } | 'runner'

/** Null where that is more than one thing, or something else, or may go on past what was read: a job that
 *  lost its runner after a test failed in it is no matter of runners alone. */
function causeOf(job: Json, annotations: unknown): Cause | null {
  if (!Array.isArray(annotations) || annotations.length >= ANNOTATIONS) {
    return null
  }
  const tests: string[] = []
  const ended: string[] = []
  let lost = false
  let stopped = false
  for (const entry of failures(annotations)) {
    const message = stripAnsiEscapeSequences(said(entry.message))
    const test = testOf(entry)
    const [, code] = STEP_ENDED.exec(message) ?? []
    if (test !== null) {
      tests.push(test)
    } else if (code !== undefined) {
      ended.push(code)
    } else if (RUNNER_LOST.test(`${said(entry.title)} ${message}`)) {
      lost = true
    } else if (STOPPED_BY_RUNNER.test(message)) {
      stopped = true
    } else {
      return null
    }
  }
  const broken = records(job.steps).filter(failed).length
  if (tests.length > 0) {
    // Marks don't say which step made them, so the tests are the whole of it only where one step failed.
    return lost || stopped || broken !== 1 || ended.length > 1 ? null : { tests }
  }
  // A step that failed by itself says so; one the runner took along says it was stopped, or nothing.
  return lost && ended.every((code) => STOPPED.has(code)) && broken <= ended.length
    ? 'runner'
    : null
}

/** The failed jobs a link is about: the one it names, or all of its run's. */
function brokenJobs(run: Json, jobId: string | null): Json[] {
  const jobs = records(run.jobs).filter(failed)
  return jobId === null ? jobs : jobs.filter(({ databaseId }) => String(databaseId) === jobId)
}

/** What a run shows, from `gh run view` and each failed job's annotations. Null wherever that leaves a
 *  doubt: a run that did not fail or still goes, one that names no test, one broken as a whole, one that
 *  failed for several reasons, one of which not everything was read, one that does not say when. */
export function ciSightingOf(
  { repo, jobId }: Pick<CiRun, 'repo' | 'jobId'>,
  run: unknown,
  annotationsOf: ReadonlyMap<string, unknown>
): CiSighting | null {
  const branch = isRecord(run) ? said(run.headBranch) : ''
  const workflow = isRecord(run) ? said(run.workflowName).toLowerCase() : ''
  // More of a run that still goes may fail yet, or of one with more jobs than a page has; a job of it that
  // failed is over.
  const over =
    isRecord(run) &&
    (jobId !== null || (said(run.conclusion) !== '' && records(run.jobs).length < JOBS))
  const jobs = over ? brokenJobs(run, jobId) : []
  if (!over || !branch || !workflow || jobs.length === 0 || jobs.length > MAX_JOBS) {
    return null
  }
  // Its own time or none: when it was read says nothing of when it failed.
  const ends = jobs.map(({ completedAt }) => Date.parse(said(completedAt)) || 0)
  const causes = jobs.map((job) => causeOf(job, annotationsOf.get(String(job.databaseId))))
  if (ends.includes(0)) {
    return null
  }
  const at = Math.max(...ends)
  // One that lost its runner names no test, and neither does one that leaves a doubt.
  const tests = causes.map((cause) => (cause === null || cause === 'runner' ? [] : cause.tests))
  if (causes.every((cause) => cause === 'runner')) {
    return { key: runnerTroubleTarget({ repo, branch, workflow }), at }
  }
  const signature = [...new Set(tests.flat())].toSorted()
  return signature.length <= MAX_TESTS && tests.every((named) => named.length > 0)
    ? { key: ciFailureTarget({ repo, branch, workflow, signature: signature.join('\n') }), at }
    : null
}

export type GhJson = (args: string[]) => Promise<unknown>

export const ghJson: GhJson = async (args) => {
  const { stdout } = await ghExecFileAsync(args, {
    timeout: READ_TIMEOUT_MS,
    env: { ...process.env, GH_PROMPT_DISABLED: '1' }
  })
  return JSON.parse(stdout)
}

/** What one read of a run says, and which attempt of it that was. */
type RunRead = { attempt: string | null; sighting: CiSighting | null }

async function readRun(run: CiRun, gh: GhJson): Promise<RunRead> {
  const read = await gh([
    'run',
    'view',
    run.runId,
    '--repo',
    run.repo,
    ...(run.attempt ? ['--attempt', run.attempt] : []),
    '--json',
    'attempt,headBranch,workflowName,conclusion,jobs'
  ])
  const jobs = isRecord(read) ? brokenJobs(read, run.jobId) : []
  const annotations =
    jobs.length > MAX_JOBS
      ? []
      : await Promise.all(
          jobs.map(async ({ databaseId }) => {
            const id = String(databaseId)
            const page = `annotations?per_page=${ANNOTATIONS}`
            return [id, await gh(['api', `repos/${run.repo}/check-runs/${id}/${page}`])] as const
          })
        )
  const attempt = isRecord(read) && Number.isInteger(read.attempt) ? String(read.attempt) : null
  // Asked for one attempt and told of another, it knows nothing of the one it was asked for.
  const asked = run.attempt === null || run.attempt === attempt
  return { attempt, sighting: asked ? ciSightingOf(run, read, new Map(annotations)) : null }
}

/** Reads runs, each once in a while. One that can't be read stays its own address. */
export class CiTargets {
  private readonly known = new Map<
    string,
    { run: CiRun; sighting: CiSighting | null; until: number }
  >()

  constructor(
    private readonly gh: GhJson = ghJson,
    private readonly now: () => number = Date.now
  ) {}

  /** By link, the failure each run link shows. At most `reads` are asked for now. */
  async of(links: readonly string[], reads = 6): Promise<CiSightings> {
    let left = reads
    for (const link of new Set(links)) {
      const run = ciRunOfLink(link)
      if (run && left > 0 && !this.fresh(run)) {
        left -= 1
        await this.read(run)
      }
    }
    return this.already(links)
  }

  /** What is known of these by now. Asks nobody, so an answer never waits on GitHub. What was read too long
   *  ago is not known any more: a run may have been run again since, and nothing is held back for it. */
  already(links: readonly string[]): CiSightings {
    return Object.fromEntries(
      links.flatMap((link) => {
        const run = ciRunOfLink(link)
        const sighting = run && this.fresh(run)?.sighting
        return sighting ? [[link, sighting] as const] : []
      })
    )
  }

  /** The pages of every run known by now to show this failure in the same days, and of every run known to
   *  show another. Neither has any where this is no failure. */
  showing(about: Sighting): { same: string[]; other: string[] } {
    const shown: { same: string[]; other: string[] } = { same: [], other: [] }
    for (const { run, sighting, until } of this.known.values()) {
      if (sighting && until > this.now() && isCiTarget(about.scopeKey)) {
        const other = twoFailures(about, { scopeKey: sighting.key, seenAt: sighting.at })
        shown[other ? 'other' : 'same'].push(ciRunPage(run))
      }
    }
    return shown
  }

  private fresh(run: CiRun): { sighting: CiSighting | null } | null {
    const known = this.known.get(idOf(run))
    return known && known.until > this.now() ? known : null
  }

  private async read(run: CiRun): Promise<void> {
    const { attempt, sighting } = await readRun(run, this.gh).catch((error: unknown): RunRead => {
      console.warn('[goals] an Actions run could not be read', error)
      return { attempt: null, sighting: null }
    })
    this.keep(run, sighting)
    // The newest attempt has an address of its own too, which goes on saying this when another comes.
    if (run.attempt === null && attempt !== null) {
      this.keep({ ...run, attempt }, sighting)
    }
  }

  private keep(run: CiRun, sighting: CiSighting | null): void {
    const id = idOf(run)
    // Kept oldest read first, so what is let go is what was asked longest ago.
    this.known.delete(id)
    this.known.set(id, {
      run,
      sighting,
      until: this.now() + (sighting ? KNOWN_FOR_MS : UNKNOWN_FOR_MS)
    })
    const oldest = this.known.size > KEPT_READS ? this.known.keys().next().value : undefined
    if (oldest !== undefined) {
      this.known.delete(oldest)
    }
  }
}

/** Another attempt is another run of the same jobs, and may end another way. */
const idOf = ({ repo, runId, attempt, jobId }: CiRun): string =>
  JSON.stringify([repo, runId, attempt, jobId])
