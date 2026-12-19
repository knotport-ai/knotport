import { useTranslate } from '@/i18n/use-translate'
import { useId, useMemo, useState, useLayoutEffect, useRef, type ReactNode } from 'react'
import { cn } from '@/lib/class-names'
import { shortRef, TaskNode, type NodeData } from './TaskNode'
import { edgeCurve, relatedChain, relaxNodes, type NodeBox } from './quadrant-layout'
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

const DEFAULT_SIZE = { width: 168, height: 32 }

export function TaskPlane({
  nodes,
  edges,
  selectedKey,
  active = true,
  emptyMessage,
  onSelect,
  onDrop
}: {
  nodes: NodeData[]
  edges: TaskEdge[]
  selectedKey: string | null
  active?: boolean
  emptyMessage?: ReactNode
  onSelect: (node: NodeData) => void
  onDrop: (node: NodeData, coord: QuadrantCoord) => void
}) {
  const t = useTranslate()
  const ref = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  const [drag, setDrag] = useState<{ key: string; coord: QuadrantCoord } | null>(null)
  const [hovered, setHovered] = useState<string | null>(null)
  const [hoveredEdge, setHoveredEdge] = useState<string | null>(null)
  const elements = useRef(new Map<string, HTMLButtonElement>())
  const [boxes, setBoxes] = useState(new Map<string, { width: number; height: number }>())
  const marker = useId()
  useLayoutEffect(() => {
    const plane = ref.current
    if (!plane) {
      return
    }
    const updateSize = (width: number, height: number) => {
      // Ignore hidden (display: none) 0x0 measurements so re-entering Tasks keeps settled geometry.
      if (width <= 0 || height <= 0) {
        return
      }
      setSize((prev) => (prev.width === width && prev.height === height ? prev : { width, height }))
    }
    if (active) {
      const rect = plane.getBoundingClientRect()
      updateSize(rect.width, rect.height)
    }
    const observer = new ResizeObserver(([entry]) => {
      updateSize(entry.contentRect.width, entry.contentRect.height)
    })
    observer.observe(plane)
    return () => observer.disconnect()
  }, [active])
  const measureKey = nodes
    .map((node) => `${node.item.key}\0${node.item.title}\0${node.eta.label}\0${node.conflict}`)
    .join('\n')
  // Titles and avatars set each pill's width. Measure synchronously before paint so pills never jump.
  useLayoutEffect(() => {
    if (!active) {
      return
    }
    const next = new Map<string, { width: number; height: number }>()
    for (const [key, element] of elements.current) {
      const width = element.offsetWidth
      const height = element.offsetHeight
      if (width > 0 && height > 0) {
        next.set(key, { width, height })
      }
    }
    if (elements.current.size > 0 && next.size === 0) {
      return
    }
    setBoxes((previous) =>
      previous.size === next.size &&
      [...next].every(([key, box]) => {
        const old = previous.get(key)
        return old?.width === box.width && old.height === box.height
      })
        ? previous
        : next
    )
  }, [active, measureKey, size.width])
  const coords = new Map(
    nodes.map(({ guard }) => [guard.key, drag?.key === guard.key ? drag.coord : guard.coord])
  )
  const placed = useMemo(() => {
    if (!size.width || !size.height) {
      return null
    }
    return relaxNodes(
      nodes.map(({ guard }) => {
        const coord = drag?.key === guard.key ? drag.coord : guard.coord
        return {
          key: guard.key,
          x: coord.x * size.width,
          y: (1 - coord.y) * size.height,
          ...(boxes.get(guard.key) ?? DEFAULT_SIZE),
          fixed: drag?.key === guard.key
        }
      }),
      size.width,
      size.height
    )
  }, [nodes, drag, boxes, size])
  const boxOf = (key: string): NodeBox | null => {
    const center = placed?.get(key)
    return center ? { key, ...center, ...(boxes.get(key) ?? DEFAULT_SIZE) } : null
  }
  const chain = hovered ? relatedChain(hovered, edges) : null
  const refs = new Map(nodes.map((node) => [node.item.key, shortRef(node.item)]))
  const curves = edges.flatMap((edge) => {
    const from = boxOf(edge.from)
    const to = boxOf(edge.to)
    if (!from || !to) {
      return []
    }
    const id = JSON.stringify([edge.from, edge.to, edge.conflict])
    const lit = chain ? chain.has(edge.from) && chain.has(edge.to) : false
    return [{ edge, id, lit, ...edgeCurve(from, to, edge.conflict ? 0 : 3) }]
  })
  const label = curves.find((curve) => curve.id === hoveredEdge)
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
              <marker
                id={marker}
                viewBox="0 0 10 10"
                markerWidth="7"
                markerHeight="7"
                refX="8.5"
                refY="5"
                orient="auto"
                markerUnits="userSpaceOnUse"
              >
                <path d="M1 1.5 L9 5 L1 8.5 Z" className="fill-muted-foreground" />
              </marker>
            </defs>
            {curves.map(({ edge, id, lit, d }) => (
              <g
                key={id}
                data-task-edge={edge.conflict ? 'conflict' : 'after'}
                data-lit={lit || undefined}
                className={cn('transition-opacity duration-150', chain && !lit && 'opacity-20')}
              >
                <path
                  d={d}
                  fill="none"
                  strokeLinecap="round"
                  strokeWidth={lit || hoveredEdge === id ? 2.25 : 1.5}
                  strokeDasharray={edge.conflict ? '5 5' : undefined}
                  markerEnd={edge.conflict ? undefined : `url(#${marker})`}
                  className={
                    edge.conflict ? 'stroke-badge-warning/85' : 'stroke-muted-foreground/80'
                  }
                />
                {/* A wide invisible stroke makes the thin curve easy to point at. */}
                <path
                  d={d}
                  fill="none"
                  stroke="transparent"
                  strokeWidth={12}
                  style={{ pointerEvents: 'stroke' }}
                  onPointerEnter={() => setHoveredEdge(id)}
                  onPointerLeave={() =>
                    setHoveredEdge((current) => (current === id ? null : current))
                  }
                />
              </g>
            ))}
          </svg>
          {label && (
            <div
              role="tooltip"
              className="pointer-events-none absolute z-40 max-w-72 -translate-x-1/2 -translate-y-[calc(100%+6px)] rounded-md bg-foreground px-2 py-1 text-2xs leading-snug text-background shadow-floating"
              style={{ left: label.mid.x, top: label.mid.y }}
            >
              <span className="font-semibold">
                {label.edge.conflict
                  ? t('taskQuadrant.conflictEdge', '{{from}} and {{to}} conflict', {
                      from: refs.get(label.edge.from),
                      to: refs.get(label.edge.to)
                    })
                  : t('taskQuadrant.dependencyEdge', '{{from}} before {{to}}', {
                      from: refs.get(label.edge.from),
                      to: refs.get(label.edge.to)
                    })}
              </span>
              {label.edge.reason ? ` · ${label.edge.reason}` : null}
            </div>
          )}
          {nodes.map((node) => {
            const key = node.item.key
            return (
              <TaskNode
                key={key}
                node={node}
                coord={coords.get(key)!}
                position={placed?.get(key)}
                selected={selectedKey === key}
                emphasis={chain ? (chain.has(key) ? 'chain' : 'dim') : undefined}
                measureRef={(element) => {
                  if (element) {
                    elements.current.set(key, element)
                  } else {
                    elements.current.delete(key)
                  }
                }}
                onHover={(inside) =>
                  setHovered((current) => (inside ? key : current === key ? null : current))
                }
                onSelect={() => onSelect(node)}
                onMove={(coord) => setDrag(coord ? { key, coord } : null)}
                onDrop={(coord) => {
                  setDrag(null)
                  onDrop(node, coord)
                }}
              />
            )
          })}
        </div>
        {emptyMessage ? (
          <div className="pointer-events-none absolute inset-0 grid place-items-center text-settings-detail text-muted-foreground">
            {emptyMessage}
          </div>
        ) : null}
      </div>
    </div>
  )
}
