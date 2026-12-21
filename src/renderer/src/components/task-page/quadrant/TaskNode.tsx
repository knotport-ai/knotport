import { useTranslate } from '@/i18n/use-translate'
import type { LiveRow } from './use-live-schedule'
import { useRef } from 'react'
import { TriangleAlert } from 'lucide-react'
import { AgentIcon } from '@/components/agent/icons/AgentIcon'
import { BotAgentAvatar } from '@/components/bots/BotAgentAvatar'
import { BotAvatar } from '@/components/bots/BotAvatar'
import { BotItemStatusGlyph } from '@/components/bots/items/BotItemStatusGlyph'
import { botItemStatusName } from '@/components/bots/items/bot-item-status-name'
import { GitHubUserAvatar } from '@/components/github/github-user-avatar'
import { GitHubIcon } from '@/components/icons/GitHubIcon'
import { GitLabIcon } from '@/components/icons/GitLabIcon'
import { LinearIcon } from '@/components/icons/LinearIcon'
import { RepoMark } from '@/components/repo/RepoMark'
import { Tooltip, TooltipTrigger, TooltipContent } from '@/components/ui/tooltip'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store'
import type { TaskBoardItem } from '../board/task-board-items'
import { resolveNodeIdentity, type NodeIdentity } from './node-identity'
import {
  type estimate,
  moveBy,
  quadrantLabels,
  type TaskGuard,
  type QuadrantCoord
} from './schedule'

export function shortRef(item: TaskBoardItem) {
  if (item.source.provider === 'knotport' && item.source.kind === 'worker') {
    return `#${item.source.worker.dispatchId.slice(-6)}`
  }
  return item.ref.match(/[#!]\d+$/)?.[0] ?? item.ref
}

/** Another task on the page, seen from this one. */
export type NodeRelation = {
  kind: 'after' | 'unblocks' | 'conflict'
  peer: TaskBoardItem
  reason?: string
}

export type NodeData = {
  item: TaskBoardItem
  live?: LiveRow
  guard: TaskGuard
  conflict: string
  relations: NodeRelation[]
  yielded?: boolean
  eta: ReturnType<typeof estimate>
}

function useNodeIdentity(node: Pick<NodeData, 'item' | 'live'>): NodeIdentity {
  const repos = useAppStore((state) => state.repos)
  return resolveNodeIdentity(node.item, node.live?.row, repos)
}

/** The task's project: its repository's own mark, or the tracker it lives in. */
function ProjectMark({ item, identity }: { item: TaskBoardItem; identity: NodeIdentity }) {
  if (identity.repo) {
    return <RepoMark repo={identity.repo} />
  }
  if (item.provider === 'linear') {
    return <LinearIcon className="size-4" />
  }
  if (item.provider === 'github') {
    return <GitHubIcon className="size-4" />
  }
  return item.provider === 'gitlab' ? <GitLabIcon className="size-4" /> : null
}

/** Who works on the task: its bot, its worker's agent, or the person it is assigned to. */
function WorkerMark({ item, identity }: { item: TaskBoardItem; identity: NodeIdentity }) {
  if (identity.bot) {
    return identity.agent ? (
      <BotAgentAvatar bot={identity.bot} agent={identity.agent} />
    ) : (
      <BotAvatar bot={identity.bot} className="size-4 rounded-[4px] text-3xs" />
    )
  }
  if (identity.agent) {
    return (
      <span className="flex size-4 shrink-0 items-center justify-center overflow-hidden rounded-[4px] bg-foreground/[0.06]">
        <AgentIcon agent={identity.agent} size={12} />
      </span>
    )
  }
  const person = item.assignee
  return person ? (
    <GitHubUserAvatar
      // A non-GitHub name must not resolve to a github.com avatar; initials stand in.
      login={item.provider === 'github' ? person.login : ''}
      name={person.name ?? person.login}
      avatarUrl={person.avatarUrl}
      className="size-4 rounded-[4px]"
    />
  ) : null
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

function RelationList({ relations }: { relations: NodeRelation[] }) {
  const t = useTranslate()
  if (!relations.length) {
    return null
  }
  return (
    <ul className="space-y-0.5">
      {relations.map(({ kind, peer, reason }) => {
        const ref = shortRef(peer)
        const label =
          kind === 'after'
            ? t('taskQuadrant.waitsFor', 'Waits for {{ref}}', { ref })
            : kind === 'unblocks'
              ? t('taskQuadrant.unblocks', 'Unblocks {{ref}}', { ref })
              : t('taskQuadrant.conflictsWith', 'Conflicts with {{ref}}', { ref })
        return (
          <li
            key={`${kind}:${peer.key}`}
            className={kind === 'conflict' ? 'text-badge-warning' : 'text-muted-foreground'}
          >
            <span className="font-medium">{label}</span>
            {reason ? ` · ${reason}` : null}
          </li>
        )
      })}
    </ul>
  )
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
      <RelationList relations={node.relations} />
      {!node.relations.some((relation) => relation.kind === 'conflict') && (
        <div className={conflict ? 'text-badge-warning' : 'text-muted-foreground'}>
          {conflict || t('taskQuadrant.noConflicts', 'No write conflicts')}
        </div>
      )}
    </div>
  )
}

const tones = {
  1: 'text-slate-600 dark:text-slate-300',
  2: 'text-amber-800/90 dark:text-amber-200/85',
  3: 'text-teal-800/90 dark:text-teal-200/85',
  4: 'text-muted-foreground'
} as const

/** Status first: a blocked or running task reads the same in every quadrant. */
function chipTone(node: NodeData) {
  const status = node.live?.row.status
  if (status === 'blocked' || (!node.live && node.guard.quadrant === 2)) {
    return 'bg-amber-500/14 text-amber-800 dark:bg-amber-400/14 dark:text-amber-200'
  }
  if (status === 'running') {
    return 'bg-teal-500/14 text-teal-800 dark:bg-teal-400/14 dark:text-teal-200'
  }
  if (status === 'failed') {
    return 'bg-red-500/12 text-red-700 dark:bg-red-400/14 dark:text-red-200'
  }
  return cn('bg-current/10', node.yielded ? tones[4] : tones[node.guard.quadrant])
}

export function TaskNode({
  node,
  coord,
  position,
  selected,
  emphasis,
  measureRef,
  onHover,
  onSelect,
  onMove,
  onDrop
}: {
  node: NodeData
  coord: QuadrantCoord
  /** Center in plane pixels once the plane has spaced its nodes. */
  position?: { x: number; y: number }
  selected: boolean
  /** `dim` while another task's chain is highlighted. */
  emphasis?: 'chain' | 'dim'
  measureRef?: (element: HTMLButtonElement | null) => void
  onHover?: (hovered: boolean) => void
  onSelect: () => void
  onMove: (coord: QuadrantCoord | null) => void
  onDrop: (coord: QuadrantCoord) => void
}) {
  const { guard, item, conflict, eta } = node
  const t = useTranslate()
  const identity = useNodeIdentity(node)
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
  const itemStatus =
    item.source.provider === 'knotport' && item.source.kind === 'item'
      ? item.source.item.status
      : null
  const statusLabel = [itemStatus && botItemStatusName(itemStatus, t), status]
    .filter(Boolean)
    .join(' · ')
  const ref = shortRef(item)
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
  const context = [identity.repo?.displayName, identity.bot?.name].filter(Boolean).join(' · ')
  return (
    <Tooltip delayDuration={240}>
      <TooltipTrigger asChild>
        <button
          ref={measureRef}
          type="button"
          data-task-node={ref}
          data-quadrant={guard.quadrant}
          data-status={node.live?.row.status}
          data-eta={eta.label}
          data-emphasis={emphasis}
          aria-label={`${item.ref || ref} ${item.title} · ${statusLabel} ${eta.label}`}
          aria-pressed={selected}
          style={
            position
              ? { left: position.x, top: position.y }
              : { left: `${coord.x * 100}%`, top: `${(1 - coord.y) * 100}%` }
          }
          className={cn(
            'absolute flex h-8 w-max max-w-[15.5rem] -translate-x-1/2 -translate-y-1/2 touch-none items-center gap-1.5 rounded-full bg-surface-raised py-1 pr-1 pl-1.5 text-settings-detail text-foreground shadow-[0_1px_2px_rgb(15_23_42/0.08),0_6px_16px_-6px_rgb(15_23_42/0.18)] select-none cursor-grab transition-[opacity,background-color,box-shadow] duration-150 hover:z-20 hover:bg-accent active:z-30 active:cursor-grabbing focus-visible:z-20 focus-visible:outline-2 dark:bg-[color-mix(in_srgb,var(--foreground)_9%,var(--background))] dark:shadow-[0_1px_2px_rgb(0_0_0/0.5),0_8px_20px_-8px_rgb(0_0_0/0.7)] dark:hover:bg-[color-mix(in_srgb,var(--foreground)_14%,var(--background))]',
            selected &&
              'z-10 bg-accent dark:bg-[color-mix(in_srgb,var(--foreground)_16%,var(--background))]',
            emphasis === 'chain' && 'z-10',
            emphasis === 'dim' && 'opacity-35'
          )}
          onPointerEnter={() => onHover?.(true)}
          onPointerLeave={() => onHover?.(false)}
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
          {node.live && <span className="sr-only">{status}</span>}
          <span data-node-project="" className="flex shrink-0 empty:hidden">
            <ProjectMark item={item} identity={identity} />
          </span>
          <span data-node-worker="" className="-ml-0.5 flex shrink-0 empty:hidden">
            <WorkerMark item={item} identity={identity} />
          </span>
          {itemStatus ? <BotItemStatusGlyph status={itemStatus} /> : null}
          {/* A worker's ref is a dispatch hash. The tooltip keeps it; the title says more here. */}
          {!(item.source.provider === 'knotport' && item.source.kind === 'worker') && (
            <span className="shrink-0 font-semibold text-muted-foreground tabular-nums">{ref}</span>
          )}
          <span data-node-title="" className="min-w-0 flex-1 truncate font-medium">
            {item.title}
          </span>
          {conflict && (
            <TriangleAlert className="size-3.5 shrink-0 text-amber-700/85 dark:text-amber-300/80" />
          )}
          <span
            className={cn(
              'flex shrink-0 items-center gap-1 rounded-full px-1.5 py-0.5 text-2xs font-medium whitespace-nowrap tabular-nums',
              chipTone(node)
            )}
          >
            {node.live?.row.status === 'running' && (
              <span className="size-1.5 rounded-full bg-current motion-safe:animate-pulse" />
            )}
            {eta.label}
          </span>
        </button>
      </TooltipTrigger>
      <TooltipContent variant="tab-preview" sideOffset={8} className="max-w-80">
        <p className="mb-1 text-2xs text-muted-foreground">
          {item.ref || ref}
          {context ? ` · ${context}` : null}
        </p>
        <p className="mb-2 font-semibold">{item.title}</p>
        <ScheduleSummary node={node} />
      </TooltipContent>
    </Tooltip>
  )
}
