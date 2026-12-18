import { dispatchScan } from '../db/worker-occupancy'
import type { BoardSeed, ScheduleTask, Touch } from '../../../../shared/orchestration/scheduler'
import type { ScheduleSource } from '../db/schedule-source'

function scopes(workspace?: string | null): Touch[] {
  // Dispatches expose the worktree identity, but no narrower path manifest.
  return workspace ? [{ root: workspace, path: '.', kind: 'dir' }] : []
}

export function projectTasks(
  source: ScheduleSource,
  cards: BoardSeed[],
  knownCards: Pick<BoardSeed, 'key' | 'dispatchIds' | 'botUid'>[] = cards
) {
  const linked = new Map<string, string>()
  for (const card of knownCards) {
    if (card.botUid) {
      linked.set(`bot:${card.botUid}`, card.key)
    }
    for (const id of card.dispatchIds) {
      linked.set(id, card.key)
    }
  }
  const estimateMs = 5 * 60000
  const byDispatch = new Map<string, string>()
  const byBot = new Map<string, string>()
  const tasks = new Map<string, ScheduleTask>()
  const repositories = new Map<string, string>()
  for (const card of cards) {
    if (card.context?.repository) {
      repositories.set(card.key, card.context.repository)
    }
    if (card.botUid) {
      byBot.set(card.botUid, card.key)
    }
    for (const id of card.dispatchIds) {
      byDispatch.set(id, card.key)
    }
    tasks.set(card.key, {
      key: card.key,
      status: card.status,
      after: [],
      workspace: card.workspace,
      touches: scopes(card.workspace),
      scan: source.scans.get(card.key)?.placement,
      queuedAt: card.updatedAt,
      estimateMs,
      priority: card.status === 'queued' ? 40 : 75,
      checkpointable: false
    })
  }
  const keys = new Map<string, string>()
  for (const row of source.rows) {
    const key =
      (row.dispatchId && byDispatch.get(row.dispatchId)) ||
      (row.botUid && byBot.get(row.botUid)) ||
      `task:${row.taskId}`
    keys.set(row.taskId, key)
  }
  // A card can absorb multiple dispatches. Choose one inherited pin by the user revision clock.
  const inherited = new Map<string, string>()
  for (const [taskId, key] of keys) {
    if (source.preferences.has(key) || source.resetKeys.has(key)) {
      continue
    }
    const candidate = `task:${taskId}`
    const revision = source.preferenceRevisions.get(candidate)
    const previous = inherited.get(key)
    if (
      revision !== undefined &&
      (!previous || revision > source.preferenceRevisions.get(previous)!)
    ) {
      inherited.set(key, candidate)
    }
  }
  for (const row of source.rows) {
    const key = keys.get(row.taskId)!
    const existing = tasks.get(key)
    const linkedKey =
      (row.dispatchId && linked.get(row.dispatchId)) ||
      (row.botUid && linked.get(`bot:${row.botUid}`))
    const linkedScan = linkedKey ? source.scans.get(linkedKey)?.placement : undefined
    const after = new Set(existing?.after)
    let blocked = row.status === 'blocked'
    for (const id of row.deps) {
      const dep = keys.get(id)
      if (!dep) {
        blocked = true
      } else if (dep !== key) {
        after.add(dep)
      }
    }
    const running = row.running || existing?.status === 'running'
    const touches = [...(existing?.touches ?? []), ...scopes(row.workspace)]
    tasks.set(key, {
      key,
      account: row.agent ?? existing?.account,
      workspace: existing?.workspace ?? row.workspace ?? undefined,
      after: [...after],
      touches,
      queuedAt: row.created,
      startedAt: existing?.startedAt ?? row.started,
      estimateMs,
      priority: running ? 80 : blocked ? 70 : 45,
      checkpointable: false,
      status: running ? 'running' : blocked ? 'blocked' : 'queued',
      scan: dispatchScan(
        linkedScan ?? existing?.scan,
        source.scans.get(`task:${row.taskId}`)?.placement
      ),
      work: existing?.work ?? {
        runId: row.runId,
        objective: row.objective,
        taskId: row.taskId,
        dispatchId: row.dispatchId,
        title: row.title
      }
    })
  }
  for (const task of tasks.values()) {
    task.preference = source.preferences.get(inherited.get(task.key) ?? task.key)
    const scan = task.scan
    if (!scan) {
      continue
    }
    task.estimateMs = scan.minutes * 60000
    const scope = repositories.get(task.key) ?? task.touches[0]?.root ?? task.work?.runId
    if (scope && scope.length <= 2039) {
      for (const path of scan.modules) {
        task.touches.push({ root: `inferred:${scope}`, path, kind: 'dir' })
      }
    }
    const resolve = (id: string) => (id.startsWith('task:') ? keys.get(id.slice(5)) : id)
    if (scan.links?.length) {
      // A reason names the card its task resolves to, as the prerequisite does.
      task.scan = {
        ...scan,
        links: scan.links.map((link) => ({ ...link, key: resolve(link.key) ?? link.key }))
      }
    }
    for (const id of scan.after) {
      const dep = resolve(id)
      if (dep && tasks.has(dep) && !task.after.includes(dep) && !wouldCycle(tasks, task.key, dep)) {
        task.after.push(dep)
      }
    }
    // A conflict the scan found holds the pair apart like a shared write, in both directions.
    for (const link of scan.links ?? []) {
      const peer = link.kind === 'conflict' ? resolve(link.key) : undefined
      if (!peer || peer === task.key || !tasks.has(peer)) {
        continue
      }
      const root = `related:${[task.key, peer].sort().join('\n')}`
      if (root.length > 2048) {
        continue
      }
      for (const touches of [task.touches, tasks.get(peer)!.touches]) {
        if (!touches.some((touch) => touch.root === root)) {
          touches.push({ root, path: '.', kind: 'dir' })
        }
      }
    }
  }
  return [...tasks.values()]
}

// A suggestion can never replace a real prerequisite or make the scheduler reject the graph.
function wouldCycle(tasks: Map<string, ScheduleTask>, key: string, dep: string) {
  const seen = new Set<string>()
  const pending = [dep]
  while (pending.length) {
    const current = pending.pop()!
    if (current === key) {
      return true
    }
    if (seen.has(current)) {
      continue
    }
    seen.add(current)
    pending.push(...(tasks.get(current)?.after ?? []))
  }
  return false
}
