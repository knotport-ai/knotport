import { createContext, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { runtimeRpcTargetForAuthorityKey } from '@/runtime/rpc/targets/runtime-client-target'
import { getWorkItemRepo } from '@/lib/work-items/work-item-repo-row'
import { useAppStore } from '@/store'
import { botItemDispatchIds } from '../../../../../shared/work-items/task-board-knotport'
import {
  getRepoExecutionHostId,
  type ExecutionHostId
} from '../../../../../shared/execution-host/execution-host'
import type {
  BoardSeed,
  Frame,
  ProposalResult,
  ScheduleRow
} from '../../../../../shared/orchestration/scheduler'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type { TaskBoardCard } from '../board/use-task-board-columns'
import { knotportWorkerBoardItem, type TaskBoardItem } from '../board/task-board-items'
import { subscribeSchedule, subscribeTelemetry } from './schedule-feed'
import { quadrantOf, type QuadrantCoord, type TaskGuard } from './schedule'
import { resourcePool, workerUsage, type ResourcePool } from './remediation'

export const PreviewSchedule = createContext(false)
type Group = { target: RuntimeClientTarget; cards: BoardSeed[] }
type ReceivedFrame = Frame & { receivedAt: number }
export type LiveRow = {
  item: TaskBoardItem
  row: ScheduleRow
  frame: ReceivedFrame
  target: RuntimeClientTarget
  standalone: boolean
}

const lastFramesByHost = new Map<string, ReceivedFrame>()
const lastReadingsByTarget = new Map<string, ResourcePool>()

function targetKey(target: RuntimeClientTarget): string {
  return target.kind === 'environment' ? `env:${target.environmentId}` : 'local'
}

function frameCacheKey(host: string, target: RuntimeClientTarget): string {
  return `${host}\0${targetKey(target)}`
}

function seedCachedFrames(
  groups: ReadonlyMap<string, Group>
): Map<string, ReceivedFrame | undefined> {
  const initial = new Map<string, ReceivedFrame | undefined>()
  for (const [host, group] of groups) {
    const cached = lastFramesByHost.get(frameCacheKey(host, group.target))
    if (cached) {
      initial.set(host, cached)
    }
  }
  return initial
}

export function resetLiveScheduleCacheForTests(): void {
  lastFramesByHost.clear()
  lastReadingsByTarget.clear()
}

export function useLiveSchedule(
  cards: TaskBoardCard[],
  active: boolean,
  includeWork: boolean,
  linearHost?: ExecutionHostId
) {
  const repos = useAppStore((s) => s.repos)
  const activeWorktreeId = useAppStore((s) => s.activeWorktreeId)
  const groups = useMemo(() => {
    const result = new Map<string, Group>()
    if (includeWork) {
      result.set('local', { target: { kind: 'local' }, cards: [] })
    }
    for (const { item, workspace, column, agent } of cards) {
      const source = item.source
      const bot = source.provider === 'knotport' && source.kind === 'item' ? source : null
      const worker =
        source.provider === 'knotport' && source.kind === 'worker' ? source.worker : null
      const repo =
        source.provider === 'github' || source.provider === 'gitlab'
          ? getWorkItemRepo(repos, source.item)
          : null
      const host =
        workspace?.hostId ??
        (source.provider === 'linear'
          ? linearHost
          : source.provider === 'knotport'
            ? bot?.bot.hostId
            : source.item.repoHostId) ??
        (repo ? getRepoExecutionHostId(repo) : 'local')
      const target = runtimeRpcTargetForAuthorityKey(host)
      if (!target) {
        continue
      }
      const group = result.get(host) ?? { target, cards: [] }
      const description = source.provider === 'linear' ? source.item.description : undefined
      const links =
        source.provider === 'linear'
          ? (source.item.subIssues ?? []).map(
              (child) => `${child.identifier} ${child.title} ${child.url}`
            )
          : source.provider === 'github' || source.provider === 'gitlab'
            ? [source.item.branchName, source.item.baseRefName].filter(
                (value): value is string => !!value
              )
            : []
      group.cards.push({
        context: bot
          ? undefined
          : {
              title: item.title.slice(0, 512),
              description: description?.slice(0, 2000),
              state: [
                item.state,
                item.providerStateName,
                item.providerStateType,
                item.reviewDecision,
                source.provider === 'linear' ? source.item.dueDate : null
              ]
                .filter(Boolean)
                .join(' ')
                .slice(0, 160),
              labels: item.labels.slice(0, 32).map((label) => label.slice(0, 120)),
              ref: item.ref.slice(0, 512),
              url: item.url.slice(0, 2048),
              links: links.slice(0, 16).map((link) => link.slice(0, 512)),
              repository: repo?.displayName.slice(0, 512)
            },
        key: item.key,
        dispatchIds: bot ? botItemDispatchIds(bot.item) : worker ? [worker.dispatchId] : [],
        botUid: bot?.item.uid,
        workspace: workspace?.id ?? worker?.worktreeId ?? undefined,
        status: column === 'needs-you' ? 'blocked' : agent === 'working' ? 'running' : 'queued',
        updatedAt: Date.parse(item.updatedAt) || 0
      })
      result.set(host, group)
    }
    if (!result.size) {
      result.set('local', { target: { kind: 'local' }, cards: [] })
    }
    return result
  }, [cards, repos, includeWork, linearHost])
  const groupsSignature = useMemo(
    () =>
      JSON.stringify(
        [...groups].map(([host, group]) => [host, targetKey(group.target), group.cards])
      ),
    [groups]
  )
  const primary = [...groups.values()][0]
  const primaryTargetKey = targetKey(primary.target)
  const [frames, setFrames] = useState<Map<string, ReceivedFrame | undefined>>(() =>
    seedCachedFrames(groups)
  )
  const [readings, setReadings] = useState<ResourcePool>(
    () => lastReadingsByTarget.get(primaryTargetKey) ?? resourcePool()
  )
  const readingsTargetRef = useRef(primaryTargetKey)
  const startScheduleSubscriptions = useEffectEvent(() =>
    [...groups].map(([host, group]) => {
      const cacheKey = frameCacheKey(host, group.target)
      return subscribeSchedule(group.target, group.cards, (frame) => {
        const received = frame && { ...frame, receivedAt: Date.now() }
        if (received) {
          lastFramesByHost.set(cacheKey, received)
        } else {
          lastFramesByHost.delete(cacheKey)
        }
        setFrames((prev) => new Map(prev).set(host, received))
      })
    })
  )
  const startTelemetrySubscription = useEffectEvent((wtId?: string) => {
    let latest = lastReadingsByTarget.get(primaryTargetKey)
    return subscribeTelemetry(
      primary.target,
      (sample) => {
        latest = resourcePool(sample, latest)
        lastReadingsByTarget.set(primaryTargetKey, latest)
        setReadings(latest)
      },
      wtId
    )
  })
  useEffect(() => {
    if (!active) {
      return
    }
    // Stale-while-revalidate: keep existing frames on screen while refreshed subscriptions stream in.
    const cleanup = startScheduleSubscriptions()
    return () => cleanup.forEach((fn) => fn())
  }, [groupsSignature, active])
  const worktreeId =
    primary.cards.find((card) => card.workspace === activeWorktreeId)?.workspace ??
    primary.cards.find((card) => card.workspace)?.workspace
  useEffect(() => {
    if (!active) {
      return
    }
    const cached = lastReadingsByTarget.get(primaryTargetKey)
    if (readingsTargetRef.current !== primaryTargetKey) {
      readingsTargetRef.current = primaryTargetKey
      setReadings(cached ?? resourcePool())
    } else if (cached) {
      setReadings((last) => (last === cached ? last : cached))
    }
    return startTelemetrySubscription(worktreeId)
  }, [active, primaryTargetKey, worktreeId])
  const rows = useMemo(() => {
    const items = new Map(cards.map((c) => [c.item.key, c.item]))
    const result: LiveRow[] = []
    for (const [host, group] of groups) {
      const frame = frames.get(host)
      if (!frame) {
        continue
      }
      const qualify = (key: string) => (key.startsWith('task:') ? `${host}:${key}` : key)
      for (const raw of frame.rows) {
        const existing = items.get(raw.key)
        const work = raw.work
        if (!existing && (!includeWork || !work)) {
          continue
        }
        const row = {
          ...raw,
          key: qualify(raw.key),
          after: raw.after.map(qualify),
          conflicts: raw.conflicts.map(qualify),
          scan: raw.scan && {
            ...raw.scan,
            links: raw.scan.links?.map((link) => ({ ...link, key: qualify(link.key) }))
          }
        }
        const item = existing ?? {
          ...knotportWorkerBoardItem({
            paneKey: row.key,
            dispatchId: work!.dispatchId ?? work!.taskId,
            title: work!.title,
            agentLabel: null,
            dispatchStatus: row.status === 'running' ? 'dispatched' : 'pending',
            agentState: row.status,
            worktreeId: null,
            updatedAt: 0
          }),
          key: row.key,
          ref: `#${work!.taskId.slice(-6)}`
        }
        result.push({ item, row, frame, target: group.target, standalone: !existing })
      }
    }
    return result
  }, [cards, groups, frames, includeWork])
  const activeHosts = [...groups.keys()]
  const frame = frames.get(activeHosts[0])
  return {
    rows,
    scanStatus: activeHosts.map((host) => frames.get(host)?.scanStatus).find(Boolean),
    pool: { ...readings, ...workerUsage(frame) },
    loading: activeHosts.some((host) => !frames.has(host)),
    offline: activeHosts.some((host) => frames.has(host) && !frames.get(host))
  }
}

export async function propose(live: LiveRow, pin: QuadrantCoord | null) {
  const { frame, row, target } = live
  return callRuntimeRpc<ProposalResult>(target, 'orchestration.schedulePropose', {
    stream: frame.stream,
    verb: 'propose',
    revision: frame.revision,
    key: live.standalone ? `task:${row.work!.taskId}` : row.key,
    preference: pin
      ? { pin, priority: Math.round(pin.y * 100), preferredLane: quadrantOf(pin) }
      : null
  })
}

export function liveGuard({ item, row }: LiveRow, index: number): TaskGuard {
  const preference = row.preference ?? row.scan?.preference
  const priority = preference?.priority ?? row.priority
  const soon = row.status === 'running' || row.ready
  const lane = preference?.preferredLane ?? (priority >= 50 ? (soon ? 1 : 2) : soon ? 3 : 4)
  // Unscanned rows fill their lane's grid without crossing an axis; the plane spaces any overlap.
  const coord = preference?.pin ?? {
    x: (lane === 1 || lane === 3 ? 0.6 : 0.06) + (index % 3) * 0.16,
    y: Math.max(lane <= 2 ? 0.56 : 0.06, (lane <= 2 ? 0.94 : 0.44) - Math.floor(index / 3) * 0.1)
  }
  return {
    key: item.key,
    provider: item.provider,
    tier: row.scan?.tier ?? (priority >= 75 ? 'L3' : priority >= 50 ? 'L2' : 'L1'),
    after: row.after,
    writes: [],
    priority,
    coord,
    quadrant: quadrantOf(coord),
    scheduledAt: row.startMs ?? 0,
    runMinutes: ((row.finishMs ?? 0) - (row.startMs ?? 0)) / 60000
  }
}
