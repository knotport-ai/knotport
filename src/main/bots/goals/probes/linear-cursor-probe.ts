// A Linear team's issues, by when they last changed.
import * as z from 'zod'
import { GoalProbeTargetSchemas } from '../../../../shared/bots/bot-goal-probes'
import type {
  LinearMcpIssueListRequest,
  LinearMcpIssueListResult
} from '../../../../shared/linear/mcp-issue-list'
import { lazyZodSchema } from '../../../../shared/schema/lazy-zod-schema'
import { readWatermark, timeOf } from './probe-json'
import { onceKey, PROBE_PAGE, type GoalProbeAdapter } from './probe-adapter'

export type LinearIssueReader = (
  request: LinearMcpIssueListRequest
) => Promise<Pick<LinearMcpIssueListResult, 'issues'>>

const Watermark = lazyZodSchema(() => z.object({ since: z.number() }))

export function linearCursorProbe(list: LinearIssueReader): GoalProbeAdapter {
  const place = (target: Record<string, unknown>) =>
    GoalProbeTargetSchemas.linear_cursor.parse(target)
  return {
    minIntervalMs: 5 * 60 * 1000,
    head: async (target, { now }) => {
      const { issues } = await list({ ...place(target), orderBy: 'updatedAt', limit: 1 })
      return JSON.stringify({ since: timeOf(issues[0]?.updatedAt) || now })
    },
    poll: async (target, watermark) => {
      const { since } = readWatermark(Watermark, watermark)
      const { issues } = await list({
        ...place(target),
        orderBy: 'updatedAt',
        updatedAt: new Date(since).toISOString(),
        limit: PROBE_PAGE
      })
      const newest = Math.max(since, ...issues.map((issue) => timeOf(issue.updatedAt)))
      const facts = issues.flatMap((issue) => {
        const at = timeOf(issue.updatedAt)
        // Linear's filter takes the watermark's own moment too.
        if (at <= since) {
          return []
        }
        const created = timeOf(issue.createdAt) > since
        const event = created ? 'issue_created' : 'issue_updated'
        const state = issue.state?.name ? ` is ${issue.state.name}` : ''
        return [
          {
            source: 'linear' as const,
            key: created
              ? onceKey(event, issue.identifier)
              : `${event}:${issue.identifier}@${issue.updatedAt}`,
            event,
            summary: `${issue.identifier}${state}: ${issue.title}`,
            url: issue.url,
            occurredAt: at,
            anchor: `linear:${issue.identifier.toLowerCase()}`,
            fields: {
              place: issue.team?.key ?? undefined,
              subject: issue.identifier,
              state: issue.state?.name ?? undefined,
              state_type: issue.state?.type ?? undefined,
              priority: issue.priority ?? undefined
            }
          }
        ]
      })
      return { facts, watermark: JSON.stringify({ since: newest }) }
    }
  }
}
