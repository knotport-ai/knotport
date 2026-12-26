// A repository's pull requests, issues or checks, read with the ETag of the last answer: nothing new
// costs no GitHub quota.
import * as z from 'zod'
import { GoalProbeTargetSchemas } from '../../../../shared/bots/bot-goal-probes'
import { lazyZodSchema } from '../../../../shared/schema/lazy-zod-schema'
import type { GitHubConditionalRead } from '../../../github/api/github-rest-revalidation'
import { readWatermark, timeOf } from './probe-json'
import {
  onceKey,
  PROBE_PAGE,
  type GoalProbeAdapter,
  type GoalProbeContext,
  type GoalProbeFact
} from './probe-adapter'
import { eventWords } from './connector-event-probe'

export type GitHubConditionalReader = (
  repo: string,
  endpoint: string,
  etag: string | null,
  signal: AbortSignal
) => Promise<GitHubConditionalRead>

const Watermark = lazyZodSchema(() => z.object({ etag: z.string().nullable(), since: z.number() }))

const Entries = lazyZodSchema(() =>
  z.array(
    z.object({
      number: z.number(),
      title: z.string(),
      html_url: z.string(),
      state: z.string(),
      draft: z.boolean().optional(),
      created_at: z.string(),
      updated_at: z.string(),
      closed_at: z.string().nullish(),
      merged_at: z.string().nullish(),
      user: z.object({ login: z.string() }).nullish(),
      base: z
        .object({
          ref: z.string(),
          repo: z.object({ default_branch: z.string().optional() }).nullish()
        })
        .optional(),
      /** The issues list holds pull requests too; they carry this. */
      pull_request: z.unknown().optional()
    })
  )
)

const CheckRuns = lazyZodSchema(() =>
  z.object({
    check_runs: z.array(
      z.object({
        id: z.number(),
        name: z.string(),
        html_url: z.string().nullish(),
        head_sha: z.string(),
        conclusion: z.string().nullish(),
        completed_at: z.string().nullish()
      })
    )
  })
)

const FAILED_CONCLUSIONS: ReadonlySet<string> = new Set([
  'failure',
  'timed_out',
  'action_required',
  'startup_failure'
])

type Read = { facts: GoalProbeFact[]; newest: number }

export function githubPollProbe(read: GitHubConditionalReader): GoalProbeAdapter {
  const fetchSince = async (
    target: Record<string, unknown>,
    from: { etag: string | null; since: number },
    { signal }: GoalProbeContext
  ): Promise<{ etag: string | null; rows: Read | null }> => {
    const { repo, what, ref } = GoalProbeTargetSchemas.github_poll.parse(target)
    const endpoint =
      what === 'checks'
        ? `repos/${repo}/commits/${encodeURIComponent(ref ?? 'HEAD')}/check-runs?per_page=${PROBE_PAGE}`
        : `repos/${repo}/${what}?state=all&sort=updated&direction=desc&per_page=${PROBE_PAGE}`
    const answer = await read(repo, endpoint, from.etag, signal)
    if (answer.notModified) {
      return { etag: answer.etag, rows: null }
    }
    const body: unknown = JSON.parse(answer.body)
    return {
      etag: answer.etag,
      rows:
        what === 'checks'
          ? checkFacts(repo, body, from.since, ref === undefined)
          : entryFacts(repo, what, body, from.since)
    }
  }
  return {
    minIntervalMs: 5 * 60 * 1000,
    head: async (target, context) => {
      const { etag, rows } = await fetchSince(
        target,
        { etag: null, since: Number.MAX_SAFE_INTEGER },
        context
      )
      return JSON.stringify({ etag, since: rows?.newest || context.now })
    },
    poll: async (target, watermark, context) => {
      const from = readWatermark(Watermark, watermark)
      const { etag, rows } = await fetchSince(target, from, context)
      return {
        facts: rows?.facts ?? [],
        watermark: JSON.stringify({ etag, since: Math.max(from.since, rows?.newest ?? 0) })
      }
    }
  }
}

function entryFacts(repo: string, what: 'pulls' | 'issues', body: unknown, since: number): Read {
  const all = Entries.parse(body)
  const entries = all.filter((entry) => what === 'pulls' || entry.pull_request === undefined)
  return {
    // Every row counts toward the newest, so a pull request in the issues list isn't waited on.
    newest: Math.max(0, ...all.map((entry) => timeOf(entry.updated_at))),
    facts: entries.flatMap((entry) => {
      const at = timeOf(entry.updated_at)
      if (at <= since) {
        return []
      }
      const subject = `${repo}#${entry.number}`
      const kind = what === 'pulls' ? 'pr' : 'issue'
      const merged = timeOf(entry.merged_at) > since
      const event = merged
        ? 'pr_merged'
        : timeOf(entry.closed_at) > since
          ? `${kind}_closed`
          : timeOf(entry.created_at) > since
            ? `${kind}_opened`
            : `${kind}_updated`
      const once = merged || event === `${kind}_opened`
      return [
        {
          source: 'github' as const,
          key: once ? onceKey(event, subject) : `${event}:${subject}@${entry.updated_at}`,
          event,
          summary: `${eventWords(event)} in ${subject}: ${entry.title}`,
          url: entry.html_url,
          occurredAt: at,
          anchor: `github:${subject}`,
          fields: {
            place: repo,
            subject,
            state: entry.state,
            draft: entry.draft === true,
            author: entry.user?.login,
            ...(entry.base?.repo?.default_branch
              ? { branch_is_default: entry.base.ref === entry.base.repo.default_branch }
              : {})
          }
        }
      ]
    })
  }
}

/** Only checks that ended badly: one that passed is what was expected. */
function checkFacts(repo: string, body: unknown, since: number, defaultBranch: boolean): Read {
  const { check_runs: runs } = CheckRuns.parse(body)
  return {
    newest: Math.max(0, ...runs.map((run) => timeOf(run.completed_at))),
    facts: runs.flatMap((run) => {
      const at = timeOf(run.completed_at)
      if (at <= since || !FAILED_CONCLUSIONS.has(run.conclusion ?? '')) {
        return []
      }
      return [
        {
          source: 'github' as const,
          key: `check:${repo}:${run.id}`,
          event: 'ci_failed',
          summary: `CI failed in ${repo}: ${run.name} (${run.head_sha.slice(0, 7)})`,
          ...(run.html_url ? { url: run.html_url } : {}),
          occurredAt: at,
          anchor: `github:${repo}@${run.head_sha}`,
          fields: {
            place: repo,
            check: run.name,
            conclusion: run.conclusion ?? undefined,
            branch_is_default: defaultBranch
          }
        }
      ]
    })
  }
}
