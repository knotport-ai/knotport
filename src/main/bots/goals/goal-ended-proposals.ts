// Proposals the host ends itself: ones whose work something else already does, and ones about a pull
// request or issue that was merged or closed since. Nobody passed on them, so nothing is learned; what
// asked for them, an item or Up next, only stops asking.
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import { versionsOf } from './goal-acceptance'
import { letGoOfEnded } from './goal-briefed-item'
import { ghJson, type GhJson } from './goal-ci-target'
import { GOAL_CLOSE_NOTES } from './goal-close-notes'
import { readOpenItems } from './goal-open-work'
import type { StoredGoalProposal } from './goal-proposal-row'
import { githubNumberOf, targetLabel } from './goal-target'

/** How often one pull request or issue is asked about, and how many in a minute. */
const READ_EVERY_MS = 15 * 60 * 1000
const READS_PER_TICK = 5
const KEPT_READS = 500

/** Ends every open proposal an open item, or another one said yes to, already does, and says so on the item
 *  of one its owner turned to. Nothing ends while what is open can't be read. Returns the bots whose goals
 *  read differently for it. */
export async function endCovered(
  runtime: KnotportRuntimeService,
  { ask = false }: { ask?: boolean } = {}
): Promise<string[]> {
  const proposals = await runtime.goals.proposalsWithTarget()
  if (proposals.length === 0) {
    return []
  }
  // How their items stand comes first: whatever their owner does on one from here on keeps it.
  const versions = await versionsOf(runtime, proposals)
  const openItems = await readOpenItems(runtime, { ask })
  return openItems
    ? letGoOfEnded(
        runtime,
        await runtime.goals.endTakenProposals(openItems, versions, GOAL_CLOSE_NOTES.covered)
      )
    : []
}

type Closed = { at: number; merged: boolean }

/** How a pull request or issue ended; null while it is open, or when GitHub said neither. */
export function closedOf(issue: unknown): Closed | null {
  if (typeof issue !== 'object' || issue === null || !('state' in issue)) {
    return null
  }
  const at = 'closed_at' in issue ? Date.parse(String(issue.closed_at)) : Number.NaN
  const pull = 'pull_request' in issue ? issue.pull_request : null
  return issue.state === 'closed' && !Number.isNaN(at)
    ? {
        at,
        merged:
          typeof pull === 'object' &&
          pull !== null &&
          'merged_at' in pull &&
          Boolean(pull.merged_at)
      }
    : null
}

/** Ends, each minute, what needs no answer any more. Of what open proposals are about it asks GitHub a few
 *  times a minute. One that was closed before it was proposed was proposed knowing that, so only a later
 *  close ends it. */
export class EndedProposals {
  private readonly readAt = new Map<string, number>()

  constructor(
    private readonly runtime: KnotportRuntimeService,
    private readonly gh: GhJson = ghJson
  ) {}

  /** Returns the bots whose goals read differently for it. */
  async end(now: number): Promise<Set<string>> {
    return new Set([
      ...(await endCovered(this.runtime, { ask: true })),
      ...(await this.endSettled(now))
    ])
  }

  private async endSettled(now: number): Promise<string[]> {
    const byTarget = new Map<string, StoredGoalProposal[]>()
    for (const proposal of await this.runtime.goals.proposalsWithTarget()) {
      const key = proposal.scopeKey
      if (key !== null && githubNumberOf(key)) {
        byTarget.set(key, [...(byTarget.get(key) ?? []), proposal])
      }
    }
    const due = [...byTarget.keys()]
      .filter((key) => now - (this.readAt.get(key) ?? 0) >= READ_EVERY_MS)
      .toSorted((a, b) => (this.readAt.get(a) ?? 0) - (this.readAt.get(b) ?? 0))
      .slice(0, READS_PER_TICK)
    const changed: string[] = []
    for (const key of due) {
      const proposals = byTarget.get(key) ?? []
      // Before GitHub is asked, which takes a while: what their owner does meanwhile keeps an item.
      const versions = await versionsOf(this.runtime, proposals)
      const closed = await this.read(key, now)
      if (closed) {
        const note = `What this was about is settled: ${targetLabel(key)} was ${closed.merged ? 'merged' : 'closed'}.`
        const endings = await this.runtime.goals.endSettledProposals(
          proposals.map(({ id }) => id),
          { note },
          { settledAt: closed.at, versions }
        )
        changed.push(...(await letGoOfEnded(this.runtime, endings, note)))
      }
    }
    return changed
  }

  private async read(key: string, now: number): Promise<Closed | null> {
    const { repo, number } = githubNumberOf(key)!
    // Kept oldest first, so what is no longer proposed is what is let go.
    this.readAt.delete(key)
    this.readAt.set(key, now)
    const oldest = this.readAt.size > KEPT_READS ? this.readAt.keys().next().value : undefined
    if (oldest !== undefined) {
      this.readAt.delete(oldest)
    }
    try {
      return closedOf(await this.gh(['api', `repos/${repo}/issues/${number}`]))
    } catch (error) {
      console.warn('[goals] what a proposal is about could not be read', error)
      return null
    }
  }
}
