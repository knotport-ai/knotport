import { useTranslate } from '@/i18n/use-translate'
import type { LiveRow } from './use-live-schedule'
import { useRef } from 'react'
import { TriangleAlert } from 'lucide-react'
import { BotAvatar } from '@/components/bots/BotAvatar'
import { GitHubIcon } from '@/components/icons/GitHubIcon'
import { GitLabIcon } from '@/components/icons/GitLabIcon'
import { LinearIcon } from '@/components/icons/LinearIcon'
import { RepoMark } from '@/components/repo/RepoMark'
import { Tooltip, TooltipTrigger, TooltipContent } from '@/components/ui/tooltip'
import { cn } from '@/lib/class-names'
import { getWorkItemRepo } from '@/lib/work-items/work-item-repo-row'
import { useAppStore } from '@/store'
import type { TaskBoardItem } from '../board/task-board-items'
import { AgentTile } from '../board/TaskBoardKnotportParts'
import {
  type estimate,
  moveBy,
  quadrantLabels,
  type TaskGuard,
  type QuadrantCoord
} from './schedule'

function TaskMark({ item }: { item: TaskBoardItem }) {
  const { source } = item
  const repos = useAppStore((state) => state.repos)
  if (source.provider === 'knotport') {
    return source.kind === 'item' ? (
      <BotAvatar bot={source.bot} className="size-4" />
    ) : (
      <AgentTile />
    )
  }
  if (source.provider === 'linear') {
    return <LinearIcon className="size-4" />
  }
  const repo = getWorkItemRepo(repos, source.item)
  if (repo && (repo.picture || (repo.repoIcon && repo.repoIcon.type !== 'emoji'))) {
    return <RepoMark repo={repo} />
  }
  return source.provider === 'github' ? (
    <GitHubIcon className="size-4" />
  ) : (
    <GitLabIcon className="size-4" />
  )
}

export function shortRef(item: TaskBoardItem) {
  if (item.source.provider === 'knotport' && item.source.kind === 'worker') {
    return `#${item.source.worker.dispatchId.slice(-6)}`
  }
  return item.ref.match(/[#!]\d+$/)?.[0] ?? item.ref
}

export type NodeData = {
  item: TaskBoardItem
  live?: LiveRow
  guard: TaskGuard
  conflict: string
  yielded?: boolean
  eta: ReturnType<typeof estimate>
}

function useTaskStatus(live: LiveRow | undefined) {
  const t = useTranslate()
  if (!live) {
    return ''
  }
  switch (live.row.status) {
    case 'queued':
      return t('taskBoard.knotport.queued', 'Queued')
    case 'running':
      return t('taskQuadrant.running', 'Running')
    case 'failed':
      return t('taskBoard.knotport.failed', 'Failed')
    case 'blocked':
      return t('taskQuadrant.blocked', 'Blocked')
    case 'succeeded':
      return t('taskQuadrant.succeeded', 'Succeeded')
  }
}

export function ScheduleSummary({ node }: { node: NodeData }) {
  const t = useTranslate()
  const status = useTaskStatus(node.live)
  const { guard, eta, conflict } = node
  return (
    <div className="space-y-1 text-2xs leading-relaxed">
      <div className="flex flex-wrap items-center gap-x-2 font-medium">
        <span>
          Q{guard.quadrant} · {quadrantLabels(t)[guard.quadrant][0]}
        </span>
        <span>
          {t('taskQuadrant.priority', 'Priority {{priority}}', { priority: guard.priority })}
        </span>
        <span>{guard.tier}</span>
        {node.live && (
          <span>
            {t('taskQuadrant.effective', '{{status}} · Effective priority {{priority}}', {
              status,
              priority: node.live.row.effectivePriority
            })}
          </span>
        )}
      </div>
      {node.live?.row.scan && (
        <div className="text-muted-foreground">
          {t('taskQuadrant.rationale', 'Superagent · {{reason}}', {
            reason: node.live.row.scan.rationale
          })}
        </div>
      )}
      <div className="text-muted-foreground">
        {t('taskQuadrant.eta', 'Estimated finish {{label}} · {{wait}}m queue + {{run}}m work', {
          label: eta.label,
          wait: eta.wait,
          run: eta.run
        })}
      </div>
      <div
        className={conflict ? 'text-amber-800/90 dark:text-amber-200/85' : 'text-muted-foreground'}
      >
        {conflict || t('taskQuadrant.noConflicts', 'No write conflicts')}
      </div>
    </div>
  )
}

const tones = {
  1: 'text-slate-600 dark:text-slate-300',
  2: 'text-amber-800/90 dark:text-amber-200/85',
  3: 'text-teal-800/90 dark:text-teal-200/85',
  4: 'text-muted-foreground'
} as const

export function TaskNode({
  node,
  coord,
  selected,
  onSelect,
  onMove,
  onDrop
}: {
  node: NodeData
  coord: QuadrantCoord
  selected: boolean
  onSelect: () => void
  onMove: (coord: QuadrantCoord | null) => void
  onDrop: (coord: QuadrantCoord) => void
}) {
  const { guard, item, conflict, eta } = node
  const drag = useRef<{
    id: number
    x: number
    y: number
    width: number
    height: number
    origin: QuadrantCoord
  } | null>(null)
  const moved = useRef(false)
  const status = useTaskStatus(node.live)
  const tone = node.yielded ? tones[4] : tones[guard.quadrant]
  function point(event: React.PointerEvent<HTMLButtonElement>) {
    const start = drag.current
    if (!start || event.pointerId !== start.id) {
      return null
    }
    const dx = event.clientX - start.x
    const dy = event.clientY - start.y
    if (!moved.current && Math.hypot(dx, dy) < 4) {
      return null
    }
    moved.current = true
    return moveBy(start.origin, dx, dy, start.width, start.height)
  }
  return (
    <Tooltip delayDuration={240}>
      <TooltipTrigger asChild>
        <button
          type="button"
          data-task-node={shortRef(item)}
          data-quadrant={guard.quadrant}
          data-status={node.live?.row.status}
          data-eta={eta.label}
          aria-label={`${item.ref || shortRef(item)} ${item.title} · ${status} ${eta.label}`}
          aria-pressed={selected}
          style={{
            left: `${coord.x * 100}%`,
            top: `${(1 - coord.y) * 100}%`,
            borderWidth: { L1: 1, L2: 2, L3: 3 }[guard.tier]
          }}
          className={cn(
            'absolute flex h-9 w-max max-w-48 -translate-x-1/2 -translate-y-1/2 touch-none items-center gap-1 rounded-full border-current/30 bg-background px-2 text-settings-detail shadow-sm select-none cursor-grab hover:z-20 hover:border-current/65 active:z-30 active:cursor-grabbing focus-visible:z-20 focus-visible:outline-2',
            tone,
            selected && 'z-10 outline-2 outline-offset-2 outline-current/70'
          )}
          onPointerDown={(event) => {
            if (!event.isPrimary || event.button !== 0) {
              return
            }
            const element = event.currentTarget
            const bounds = element.parentElement!.getBoundingClientRect()
            moved.current = false
            drag.current = {
              id: event.pointerId,
              origin: coord,
              x: event.clientX,
              y: event.clientY,
              width: bounds.width,
              height: bounds.height
            }
            element.setPointerCapture(event.pointerId)
          }}
          onPointerMove={(event) => {
            const next = point(event)
            if (next) {
              onMove(next)
            }
          }}
          onPointerUp={(event) => {
            const next = point(event)
            if (next) {
              onDrop(next)
            }
            drag.current = null
          }}
          onLostPointerCapture={() => {
            drag.current = null
            onMove(null)
          }}
          onClick={(event) => {
            if (!moved.current || !event.detail) {
              onSelect()
            }
          }}
          onKeyDown={(event) => {
            const dx = Number(event.key === 'ArrowRight') - Number(event.key === 'ArrowLeft')
            const dy = Number(event.key === 'ArrowDown') - Number(event.key === 'ArrowUp')
            if (dx || dy) {
              event.preventDefault()
              event.stopPropagation()
              onDrop(moveBy(guard.coord, dx, dy, 20, 20))
            }
          }}
        >
          <span
            className={cn(
              'mr-0.5 size-1.5 shrink-0 rounded-full bg-current',
              node.live?.row.status === 'queued' && 'bg-muted-foreground',
              node.live?.row.status === 'running' && 'bg-teal-700/80 dark:bg-teal-300/80',
              (node.live ? node.live.row.status === 'running' : guard.quadrant === 1) &&
                'motion-safe:animate-pulse',
              (node.live ? node.live.row.status === 'blocked' : guard.quadrant === 2) &&
                'bg-amber-700/80 dark:bg-amber-300/80'
            )}
          />
          {node.live && <span className="sr-only">{status}</span>}
          <span className="flex shrink-0 text-foreground">
            <TaskMark item={item} />
          </span>
          <span className="truncate font-semibold text-foreground tabular-nums">
            {shortRef(item)}
          </span>
          <span className="rounded-full bg-current/10 px-1.5 py-0.5 text-2xs whitespace-nowrap tabular-nums">
            {eta.label}
          </span>
          {conflict && (
            <TriangleAlert className="size-3.5 shrink-0 text-amber-700/85 dark:text-amber-300/80" />
          )}
        </button>
      </TooltipTrigger>
      <TooltipContent variant="tab-preview" sideOffset={8}>
        <p className="mb-1 text-2xs text-muted-foreground">{item.ref}</p>
        <p className="mb-2 font-semibold">{item.title}</p>
        <ScheduleSummary node={node} />
      </TooltipContent>
    </Tooltip>
  )
}
