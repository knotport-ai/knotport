import { useId } from 'react'
import { EmptyState } from '@/components/ui/EmptyState'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { KpUiElementNode } from '../../../../../shared/kp-ui/document/kp-ui-document'
import { readKpUiText } from '../../../../../shared/kp-ui/document/kp-ui-props'
import {
  kpUiFlowPath,
  layOutKpUiFlow,
  readKpUiFlow,
  type KpUiBox,
  type KpUiFlowEdge,
  type KpUiFlowNode
} from '../../../../../shared/kp-ui/figures/kp-ui-flow'
import { useKpUiBlockScope, useKpUiPick } from './kp-ui-block-context'
import { kpUiInk, kpUiPaintColor } from './kp-ui-paint'
import { KpUiGlyph } from './KpUiIcon'

function FlowNode({
  node: { id, title, sub, icon, tone },
  box,
  picked,
  lit,
  onPick
}: {
  node: KpUiFlowNode
  box: KpUiBox
  picked: boolean
  lit: boolean
  onPick: (() => void) | null
}): React.JSX.Element {
  return (
    <foreignObject x={box.x} y={box.y} width={box.w} height={box.h} className="overflow-visible">
      <button
        type="button"
        data-kp-ui-node={id}
        aria-pressed={onPick ? picked : undefined}
        disabled={!onPick}
        onClick={onPick ?? undefined}
        className={cn(
          'flex size-full items-center gap-2.5 rounded-xl px-3 text-left transition-colors enabled:cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          picked
            ? 'bg-theme-accent-fill text-theme-accent-foreground'
            : 'bg-(--kp-node) shadow-xs enabled:hover:bg-(--kp-node-hover)'
        )}
      >
        {box.w > 116 ? (
          <KpUiGlyph
            name={icon}
            aria-hidden
            className={cn('size-4 shrink-0', lit && !picked && 'text-theme-accent-ink')}
            strokeWidth={1.7}
            color={tone && !picked ? kpUiPaintColor(tone) : 'currentColor'}
          />
        ) : null}
        <span className="flex min-w-0 flex-col">
          <span
            className={cn(
              'truncate text-(length:--kp-text-node) leading-[1.35] font-semibold',
              !picked && 'text-chat-foreground-strong'
            )}
          >
            {title}
          </span>
          {sub ? (
            <span
              className={cn(
                'truncate text-2xs leading-[1.35]',
                picked ? 'opacity-85' : 'text-chat-foreground-faint'
              )}
            >
              {sub}
            </span>
          ) : null}
        </span>
      </button>
    </foreignObject>
  )
}

/** Boxes in lanes and what passes between them. The app places everything. */
export function KpUiFlow({ node }: { node: KpUiElementNode }): React.JSX.Element {
  const t = useTranslate()
  const { scope, words, decision, arriving } = useKpUiBlockScope()
  const [picked, pick] = useKpUiPick(node)
  const id = useId()
  const data = readKpUiFlow(node, scope)
  const { width, height, lanes, boxes } = layOutKpUiFlow(data)
  if (data.nodes.length === 0) {
    const label = readKpUiText(node, 'label', scope, words)
    if (arriving) {
      return (
        <div
          data-kp-ui="Flow"
          data-kp-ui-arriving=""
          className="flex min-w-0 flex-col gap-1.5 rounded-xl bg-foreground/4 p-3.5"
        >
          {label ? <div className="font-medium text-chat-foreground">{label}</div> : null}
          <div className="min-h-36" aria-hidden="true" />
        </div>
      )
    }
    return (
      <div
        data-kp-ui="Flow"
        className="flex min-w-0 flex-col gap-1.5 rounded-xl bg-foreground/4 p-3.5"
      >
        {label ? <div className="font-medium text-chat-foreground">{label}</div> : null}
        <EmptyState
          size="row"
          kind="first-use"
          title={t('emptyState.kpUi.noDiagramData', 'No data for this diagram')}
          animate={false}
          className="-mx-3 min-h-8"
        />
      </div>
    )
  }
  const bound = node.p?.bind !== undefined
  const lit = new Set(
    data.edges.filter((edge) => edge.active).flatMap(({ from, to }) => [from, to])
  )
  const drawn = data.edges.toSorted((a, b) => Number(a.active) - Number(b.active))
  const line = (edge: KpUiFlowEdge) => {
    const from = boxes.get(edge.from)
    const to = boxes.get(edge.to)
    const returned = data.edges.some((other) => other.from === edge.to && other.to === edge.from)
    return from && to
      ? { edge, ...kpUiFlowPath(from, to, returned ? (from.x + from.y < to.x + to.y ? -7 : 7) : 0) }
      : null
  }
  const lines = drawn.map(line).filter((entry) => entry !== null)
  return (
    <svg
      data-kp-ui="Flow"
      viewBox={`0 0 ${width} ${height}`}
      role="group"
      aria-label={readKpUiText(node, 'label', scope, words) ?? undefined}
      className="block h-auto w-full overflow-visible"
    >
      <defs>
        {(['on', 'off'] as const).map((state) => (
          <marker
            key={state}
            id={`${id}${state}`}
            viewBox="0 0 10 10"
            refX="5"
            refY="5"
            markerWidth="9"
            markerHeight="9"
            markerUnits="userSpaceOnUse"
            orient="auto"
          >
            <path
              d="M2 1.5L8 5L2 8.5"
              fill="none"
              stroke={state === 'on' ? 'var(--color-theme-accent)' : kpUiInk(34)}
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </marker>
        ))}
      </defs>
      {lanes.map((lane) => (
        <g key={lane.id}>
          <rect x={lane.x} y="0" width={lane.w} height={lane.h} rx="16" fill="var(--kp-panel)" />
          <text
            x={lane.x + 16}
            y="27"
            fontSize="11"
            fontWeight="550"
            fill="var(--chat-foreground-faint)"
          >
            {lane.label}
          </text>
        </g>
      ))}
      {lines.map(({ edge, d }) => (
        <g key={edge.id} data-kp-ui-edge={edge.id} data-active={edge.active || undefined}>
          <path
            d={d}
            fill="none"
            stroke={edge.active ? 'var(--color-theme-accent)' : kpUiInk(34)}
            strokeWidth={edge.active ? 2 : 1.25}
            strokeOpacity={edge.active ? 0.35 : 0.85}
            markerEnd={`url(#${id}${edge.active ? 'on' : 'off'})`}
          />
          {edge.active ? (
            <path
              d={d}
              data-kp-ui-flowing
              fill="none"
              stroke="var(--color-theme-accent)"
              strokeWidth="3"
              strokeLinecap="round"
            />
          ) : null}
        </g>
      ))}
      {data.nodes.map((entry) => {
        const box = boxes.get(entry.id)
        return box ? (
          <FlowNode
            key={entry.id}
            node={entry}
            box={box}
            picked={bound && picked === entry.id}
            lit={lit.has(entry.id)}
            onPick={bound && decision === null ? () => pick(entry.id) : null}
          />
        ) : null
      })}
      {lines.map(({ edge, x, y }) =>
        edge.label ? (
          <text
            key={edge.id}
            x={x}
            y={y + 4}
            textAnchor="middle"
            fontSize="10.5"
            fill={edge.active ? 'var(--color-theme-accent-ink)' : 'var(--chat-foreground-faint)'}
            stroke="var(--chat-canvas)"
            strokeWidth="4"
            strokeLinejoin="round"
            paintOrder="stroke"
          >
            {edge.label}
          </text>
        ) : null
      )}
    </svg>
  )
}
