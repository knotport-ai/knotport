import { useTranslate } from '@/i18n/use-translate'
import { useId, useState, useLayoutEffect, useRef } from 'react'
import { TaskNode, type NodeData } from './TaskNode'
import { quadrantLabels, type QuadrantCoord, type TaskEdge } from './schedule'

function Axes() {
  const t = useTranslate()
  return (
    <div className="pointer-events-none absolute inset-0 text-2xs font-medium text-muted-foreground">
      <div className="absolute inset-x-6 top-1/2 h-px bg-muted-foreground/55">
        <span className="absolute right-0 -top-[3px] size-[7px] rotate-45 border-t border-r border-muted-foreground" />
        <span className="absolute right-1 top-2">{t('taskQuadrant.sooner', 'Sooner')}</span>
        <span className="absolute left-1 top-2">{t('taskQuadrant.later', 'Later')}</span>
      </div>
      <div className="absolute inset-y-6 left-1/2 w-px bg-muted-foreground/55">
        <span className="absolute -left-[3px] size-[7px] rotate-45 border-l border-t border-muted-foreground" />
        <span className="absolute top-0 left-3 whitespace-nowrap">
          {t('taskQuadrant.high', 'High priority')}
        </span>
        <span className="absolute bottom-0 left-3 whitespace-nowrap">
          {t('taskQuadrant.low', 'Low priority')}
        </span>
      </div>
      {Object.entries(quadrantLabels(t)).map(([id, [name, subtitle]], index) => (
        <div
          key={id}
          className="absolute flex items-baseline gap-2"
          style={{ [index < 2 ? 'top' : 'bottom']: 22, [index % 2 ? 'left' : 'right']: 24 }}
        >
          <span className="font-mono">Q{id}</span>
          <span className="text-xs font-semibold text-foreground/80">{name}</span>
          <span>{subtitle}</span>
        </div>
      ))}
    </div>
  )
}

function curve(
  start: QuadrantCoord,
  end: QuadrantCoord,
  width: number,
  height: number,
  conflict: boolean
) {
  const x = start.x * width,
    y = (1 - start.y) * height
  const dx = (end.x - start.x) * width,
    dy = (start.y - end.y) * height
  const bend = (conflict ? -1 : 1) * Math.min(72, Math.hypot(dx, dy) * 0.18)
  const horizontal = Math.abs(dx) > Math.abs(dy)
  const cx = x + dx / 2 + (horizontal ? 0 : bend),
    cy = y + dy / 2 + (horizontal ? bend : 0)
  // Split the quadratic at its midpoint so the direction marker stays outside both pills.
  return `M${x} ${y} Q${(x + cx) / 2} ${(y + cy) / 2} ${(2 * x + dx + 2 * cx) / 4} ${(2 * y + dy + 2 * cy) / 4} T${x + dx} ${y + dy}`
}

export function TaskPlane({
  nodes,
  edges,
  selectedKey,
  onSelect,
  onDrop
}: {
  nodes: NodeData[]
  edges: TaskEdge[]
  selectedKey: string | null
  onSelect: (node: NodeData) => void
  onDrop: (node: NodeData, coord: QuadrantCoord) => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  const [drag, setDrag] = useState<{ key: string; coord: QuadrantCoord } | null>(null)
  const marker = useId()
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) =>
      setSize({ width: entry.contentRect.width, height: entry.contentRect.height })
    )
    observer.observe(ref.current!)
    return () => observer.disconnect()
  }, [])
  const coords = new Map(
    nodes.map(({ guard }) => [guard.key, drag?.key === guard.key ? drag.coord : guard.coord])
  )
  return (
    <div className="min-h-0 flex-1 scrollbar-sleek overflow-auto">
      <div
        className="relative h-full min-h-[430px] min-w-[740px] bg-background"
        style={{
          backgroundImage:
            'radial-gradient(circle, color-mix(in srgb, var(--foreground) 10%, transparent) 0.75px, transparent 1px)',
          backgroundSize: '18px 18px'
        }}
      >
        <Axes />
        <div ref={ref} data-task-plane="" className="absolute inset-x-[104px] inset-y-16">
          <svg
            className="pointer-events-none absolute inset-0 size-full overflow-visible"
            aria-hidden
          >
            <defs>
              <marker id={marker} markerWidth="8" markerHeight="8" refX="4" refY="4" orient="auto">
                <path
                  d="M1 1 L6 4 L1 7"
                  className="stroke-slate-500 dark:stroke-slate-400"
                  strokeWidth="1.4"
                  fill="none"
                />
              </marker>
            </defs>
            {edges.map(({ from, to, conflict }) => (
              <path
                key={JSON.stringify([from, to, conflict])}
                data-task-edge={conflict ? 'conflict' : 'after'}
                fill="none"
                strokeWidth="1.5"
                strokeDasharray={conflict ? '4 5' : undefined}
                markerMid={conflict ? undefined : `url(#${marker})`}
                className={
                  conflict
                    ? 'stroke-amber-700/65 dark:stroke-amber-300/60'
                    : 'stroke-slate-500/65 dark:stroke-slate-400/65'
                }
                d={curve(
                  coords.get(from)!,
                  coords.get(to)!,
                  size.width,
                  size.height,
                  Boolean(conflict)
                )}
              />
            ))}
          </svg>
          {nodes.map((node) => (
            <TaskNode
              key={node.item.key}
              node={node}
              coord={coords.get(node.item.key)!}
              selected={selectedKey === node.item.key}
              onSelect={() => onSelect(node)}
              onMove={(coord) => setDrag(coord ? { key: node.item.key, coord } : null)}
              onDrop={(coord) => {
                setDrag(null)
                onDrop(node, coord)
              }}
            />
          ))}
        </div>
      </div>
    </div>
  )
}
