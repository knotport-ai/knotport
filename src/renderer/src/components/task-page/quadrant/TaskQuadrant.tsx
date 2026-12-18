import { installWindowVisibilityInterval } from '@/lib/window-activity/window-visibility-interval'
import { useTranslate } from '@/i18n/use-translate'
import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import { liveGuard, PreviewSchedule, propose, useLiveSchedule } from './use-live-schedule'
import { useContext, useEffect, useEffectEvent, useMemo, useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import { TaskQuadrantToolbar } from './TaskQuadrantToolbar'
import { Button } from '@/components/ui/button'
import { matchesTaskSearch, type TaskBoardColumns } from '../board/use-task-board-columns'
import type { TaskBoardItem } from '../board/task-board-items'
import { PAGE_SIZE, previewSchedule } from './preview-schedule'
import { packPages } from './quadrant-layout'
import { pageEdges } from './page-edges'
import { advanceRecovery, initialRecovery, isRecovering, samplePool } from './remediation'
import { estimate, quadrantLabels, remainingTime, schedule, type QuadrantCoord } from './schedule'
import { TaskDetailOverlay } from '../TaskDetailOverlay'
import { ScheduleSummary, shortRef, type NodeData } from './TaskNode'
import { TaskPlane } from './TaskPlane'
import { RecoveryOverlay, ResourceMonitor } from './ResourceMonitor'

// A live page holds more tasks than the simulated layout. The plane spaces them apart.
const LIVE_PAGE_SIZE = 16

export function TaskQuadrant({
  columns,
  includeWork,
  linearHost,
  search,
  detail,
  loading,
  more,
  active
}: {
  includeWork: boolean
  linearHost?: ExecutionHostId
  columns: TaskBoardColumns
  search: string
  detail: (item: TaskBoardItem, onClose: () => void) => ReactNode
  loading: boolean
  more: ReactNode
  active: boolean
}) {
  const t = useTranslate()
  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  const closeDetail = () => setSelectedKey(null)
  const [after, setAfter] = useState(true)
  const [conflicts, setConflicts] = useState(true)
  const [start] = useState(Date.now)
  const [now, setNow] = useState(start)
  const [overrides, setOverrides] = useState(new Map<string, ReturnType<typeof schedule>>())
  const [monitorOpen, setMonitorOpen] = useState(false)
  const [recovery, setRecovery] = useState(initialRecovery)
  const [page, setPage] = useState(0)
  const cards = useMemo(
    () =>
      Object.values(columns)
        .flat()
        .filter((card) => card.column !== 'done')
        .sort((a, b) => b.item.updatedAt.localeCompare(a.item.updatedAt)),
    [columns]
  )
  const preview = useContext(PreviewSchedule)
  const live = useLiveSchedule(cards, active && !preview, includeWork, linearHost)
  const batches = useMemo(() => {
    const result: Pick<NodeData, 'item' | 'guard' | 'live'>[][] = []
    if (!preview) {
      // Related tasks share a page so their dependency and conflict curves stay visible.
      const pages = packPages(
        live.rows,
        LIVE_PAGE_SIZE,
        (entry) => entry.item.key,
        (entry) => [...entry.row.after, ...entry.row.conflicts]
      )
      for (const page of pages) {
        const counts = new Map<number, number>()
        result.push(
          page.map((entry) => {
            const lane = liveGuard(entry, 0).quadrant
            const index = counts.get(lane) ?? 0
            counts.set(lane, index + 1)
            const guard = liveGuard(entry, index)
            return {
              item: entry.item,
              live: entry,
              guard: { ...guard, ...overrides.get(guard.key) }
            }
          })
        )
      }
      return result
    }
    for (let i = 0; i < cards.length; i += PAGE_SIZE) {
      const batch = cards.slice(i, i + PAGE_SIZE)
      const guards = previewSchedule(batch, start)
      result.push(
        batch.map(({ item }, index) => ({
          item,
          guard: { ...guards[index], ...overrides.get(item.key) }
        }))
      )
    }
    return result
  }, [cards, start, overrides, preview, live.rows])
  const allGuards = useMemo(() => batches.flat().map((row) => row.guard), [batches])
  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase()
    return needle
      ? batches
          .map((batch) => batch.filter((row) => matchesTaskSearch(row.item, needle)))
          .filter((batch) => batch.length)
      : batches
  }, [batches, search])
  const pages = filtered.length
  const current = Math.max(0, Math.min(page, pages - 1))
  const visible = filtered[current] ?? []
  const guards = visible.map((row) => row.guard)
  const { edges, relationsOf } = pageEdges(visible)
  const pool = preview ? samplePool(recovery, now, allGuards) : live.pool
  const nodes: NodeData[] = guards.map((guard, index) => {
    const entry = visible[index].live
    if (entry) {
      const row = entry.row
      // A worker reply can arrive between ticks. Counting from the previous tick adds a
      // spurious minute to whole-minute estimates and makes a ready task appear queued.
      const clock = Math.max(now, entry.frame.receivedAt)
      const minutes = Math.ceil(Math.max(0, (row.finishMs ?? clock) - clock) / 60000)
      const wait = Math.ceil(Math.max(0, (row.startMs ?? clock) - clock) / 60000)
      const peer = live.rows.find((r) => r.item.key === row.conflicts[0])
      const relations = relationsOf(guard.key)
      const related = relations.find((relation) => relation.kind === 'conflict' && relation.reason)
      return {
        guard,
        live: entry,
        item: entry.item,
        relations,
        eta: {
          minutes,
          wait,
          run: minutes - wait,
          label:
            row.finishMs === null ? t('taskQuadrant.blocked', 'Blocked') : remainingTime(t, minutes)
        },
        conflict: related
          ? t('taskQuadrant.conflictsWith', 'Conflicts with {{ref}}', {
              ref: shortRef(related.peer)
            })
          : row.conflicts.length
            ? t('taskQuadrant.sharedWrite', 'Shared write · {{target}}', {
                target: peer ? shortRef(peer.item) : t('taskQuadrant.workspace', 'workspace')
              })
            : ''
      }
    }
    const overlap = edges.find((e) => e.conflict && (e.from === guard.key || e.to === guard.key))
    const peer =
      overlap &&
      visible.find(
        (card) => card.item.key === (overlap.from === guard.key ? overlap.to : overlap.from)
      )
    const yielded = recovery.yielded.includes(guard.key) && guard.quadrant === 3
    return {
      guard,
      yielded,
      item: visible[index].item,
      relations: relationsOf(guard.key),
      eta: estimate(guard, now, yielded, t),
      conflict: peer
        ? t('taskQuadrant.sharedFile', 'Shared write · {{target}} · {{file}}', {
            target: shortRef(peer.item),
            file: overlap?.conflict?.split('/').at(-1)
          })
        : ''
    }
  })
  const selected = nodes.find((node) => node.item.key === selectedKey)
  useEffect(() => {
    if (!active) {
      return
    }
    return installWindowVisibilityInterval({
      run: () => setNow(Date.now()),
      intervalMs: 1500,
      slowWhileUnfocused: true
    })
  }, [active])
  const advance = useEffectEvent(() =>
    setRecovery(advanceRecovery(recovery, Date.now(), allGuards))
  )
  useEffect(() => {
    if (!isRecovering(recovery)) {
      return
    }
    const timer = setTimeout(() => advance(), recovery.phase === 'verify' ? 1200 : 2800)
    return () => clearTimeout(timer)
  }, [recovery])
  function drop(node: NodeData, coord: QuadrantCoord) {
    closeDetail()
    const time = Date.now()
    const next = schedule(coord, time)
    setNow(time)
    setOverrides((previous) => new Map(previous).set(node.guard.key, next))
    if (node.live) {
      void propose(node.live, coord)
        .then((result) => {
          if (result.rejected && result.rejected !== 'superseded') {
            toast.error(t('taskQuadrant.dragAgain', 'Schedule changed. Drag again to reschedule.'))
          }
        })
        .catch(() => toast.error(t('taskQuadrant.saveFailed', 'Could not save the schedule.')))
        .finally(() => {
          setOverrides((previous) => {
            if (previous.get(node.guard.key) !== next) {
              return previous
            }
            const copy = new Map(previous)
            copy.delete(node.guard.key)
            return copy
          })
        })
      return
    }
    const eta = estimate(
      { ...node.guard, ...next },
      time,
      recovery.yielded.includes(node.guard.key) && next.quadrant === 3,
      t
    )
    toast(
      t('taskQuadrant.rescheduled', '{{ref}} · {{quadrant}} · Priority {{priority}} · {{eta}}', {
        ref: shortRef(node.item),
        quadrant: quadrantLabels(t)[next.quadrant][0],
        priority: next.priority,
        eta: eta.label
      }),
      { duration: 2200 }
    )
  }
  return (
    <div className="@container flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <TaskQuadrantToolbar
          total={filtered.reduce((count, batch) => count + batch.length, 0)}
          preview={preview}
          offline={live.offline}
          loading={live.loading}
          current={current}
          pages={pages}
          setPage={setPage}
          more={more}
          after={after}
          conflicts={conflicts}
          onToggleAfter={() => setAfter(!after)}
          onToggleConflicts={() => setConflicts(!conflicts)}
        />
        <div data-quadrant-canvas="" className="relative flex min-h-0 flex-1 flex-col">
          {!preview && live.scanStatus && (
            <span
              role="status"
              className="pointer-events-none absolute inset-x-0 top-1 z-10 truncate text-center text-2xs text-muted-foreground"
            >
              {live.scanStatus === 'scanning'
                ? t('taskQuadrant.scanning', 'Superagent is organizing tasks…')
                : live.scanStatus === 'deferred'
                  ? t('taskQuadrant.deferred', 'Scan deferred · No model quota available')
                  : t('taskQuadrant.paused', 'Superagent scan paused')}
            </span>
          )}
          {nodes.length ? (
            <TaskPlane
              nodes={nodes}
              selectedKey={selectedKey}
              onSelect={(node) => setSelectedKey(node.item.key)}
              onDrop={drop}
              edges={edges.filter((edge) => (edge.conflict ? conflicts : after))}
            />
          ) : (
            <div className="grid flex-1 place-items-center text-settings-detail text-muted-foreground">
              {loading || (!preview && live.loading)
                ? t('taskQuadrant.loading', 'Loading tasks…')
                : t('taskQuadrant.empty', 'No open tasks in this view')}
            </div>
          )}
          {/* The overlays share space with one another without participating in the plane layout. */}
          <div className="pointer-events-none absolute inset-0 z-40 flex flex-col">
            <div className="relative min-h-0 flex-1">
              {active && selected && (
                <TaskDetailOverlay
                  itemKey={selected.item.key}
                  onClose={closeDetail}
                  summary={
                    <>
                      <div className="mb-1.5 font-semibold">
                        {t('taskQuadrant.orchestration', 'Orchestration')}{' '}
                        <span className="font-normal text-muted-foreground">
                          ·{' '}
                          {preview
                            ? t('taskQuadrant.preview', 'Preview')
                            : t('taskQuadrant.live', 'Live')}
                        </span>
                      </div>
                      <ScheduleSummary node={selected} />
                      {selected.live?.row.preference && (
                        <Button
                          variant="ghost"
                          size="xs"
                          onClick={() => {
                            if (selected.live) {
                              void propose(selected.live, null)
                                .then((result) => {
                                  if (result.rejected) {
                                    toast.error(
                                      t('taskQuadrant.retry', 'Schedule changed. Try again.')
                                    )
                                  }
                                })
                                .catch(() =>
                                  toast.error(
                                    t('taskQuadrant.resetFailed', 'Could not reset the position.')
                                  )
                                )
                            }
                          }}
                        >
                          {t('taskQuadrant.reset', 'Reset position')}
                        </Button>
                      )}
                    </>
                  }
                >
                  {selected.live?.standalone ? (
                    <div className="p-4 text-sm">
                      <h3 className="font-semibold">
                        {shortRef(selected.item)} · {selected.item.title}
                      </h3>
                      <p>{selected.live.row.work?.objective}</p>
                      <p className="text-muted-foreground">
                        {selected.live.row.work?.runId} · {selected.live.row.work?.taskId} ·{' '}
                        {selected.live.row.work?.dispatchId}
                      </p>
                    </div>
                  ) : (
                    detail(selected.item, closeDetail)
                  )}
                </TaskDetailOverlay>
              )}
            </div>
            {active && monitorOpen && (
              <RecoveryOverlay pool={pool} state={recovery} onClose={() => setMonitorOpen(false)} />
            )}
          </div>
        </div>
      </div>
      <ResourceMonitor
        open={monitorOpen}
        onOpenChange={setMonitorOpen}
        pool={pool}
        state={recovery}
        onSimulate={
          preview ? () => setRecovery(advanceRecovery(recovery, Date.now(), allGuards)) : undefined
        }
      />
    </div>
  )
}
