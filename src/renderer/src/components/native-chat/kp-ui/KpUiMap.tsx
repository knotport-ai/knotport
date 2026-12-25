import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Maximize2, Minus, Plus } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import type { KpUiElementNode } from '../../../../../shared/kp-ui/document/kp-ui-document'
import { KP_UI_MAP_HEIGHT } from '../../../../../shared/kp-ui/document/kp-ui-place-catalog'
import { readKpUiPlaces, type KpUiPlace } from '../../../../../shared/kp-ui/document/kp-ui-places'
import {
  readKpUiFlag,
  readKpUiNumber,
  readKpUiText
} from '../../../../../shared/kp-ui/document/kp-ui-props'
import type { KpUiValue } from '../../../../../shared/kp-ui/expression/kp-ui-expression'
import {
  fitKpUiMapView,
  kpUiMapCategoryPaint,
  kpUiMapGraticule,
  kpUiMapScaleBar,
  kpUiMapToScreen,
  panKpUiMap,
  projectKpUiPlace,
  revealKpUiMapPoint,
  zoomKpUiMapAt,
  type KpUiMapPoint,
  type KpUiMapView
} from '../../../../../shared/kp-ui/figures/kp-ui-map-geometry'
import { useKpUiBlockScope, useKpUiCell } from './kp-ui-block-context'
import {
  KP_UI_MAP_LABEL as LABEL,
  KP_UI_MAP_PICKED_PIN as PICKED_PIN,
  KP_UI_MAP_PIN as PIN,
  placeKpUiMapLabels
} from './kp-ui-map-labels'
import { kpUiInk, kpUiPaintColor } from './kp-ui-paint'

/** Until the frame is measured, and where nothing measures it. */
const GUESSED_WIDTH = 560
const STEP = 1.6

type Stop = KpUiPlace & { readonly at: KpUiMapPoint; readonly order: number }

function isPicked(place: KpUiPlace, value: KpUiValue): boolean {
  return value !== null && typeof value !== 'object' && String(value) === String(place.value)
}

function useFrameWidth(frame: React.RefObject<HTMLDivElement | null>): number {
  const [width, setWidth] = useState(GUESSED_WIDTH)
  useEffect(() => {
    const element = frame.current
    if (!element || typeof ResizeObserver === 'undefined') {
      return
    }
    const observer = new ResizeObserver(([entry]) => {
      const measured = Math.round(entry?.contentRect.width ?? 0)
      if (measured > 0) {
        setWidth(measured)
      }
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [frame])
  return width
}

function ZoomButton({
  label,
  onPress,
  children
}: {
  label: string
  onPress: () => void
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onPress}
      className="flex size-7 cursor-pointer items-center justify-center rounded-lg bg-(--kp-node) text-chat-foreground shadow-xs transition-colors hover:bg-(--kp-node-hover) focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none [&_svg]:size-3.5"
    >
      {children}
    </button>
  )
}

/**
 * Named stops drawn on a plain projected plane: no tiles and nothing loaded from anywhere. Drag pans,
 * the corner buttons or a pinch zoom, and picking a stop puts its id in `bind`, so a list or a
 * Carousel bound to the same cell follows it, and a stop picked there is brought into view here.
 */
export function KpUiMap({ node }: { node: KpUiElementNode }): React.JSX.Element {
  const t = useTranslate()
  const { scope, words } = useKpUiBlockScope()
  const [value, setValue] = useKpUiCell(node)
  const frame = useRef<HTMLDivElement>(null)
  const width = useFrameWidth(frame)
  const height = Math.round(
    Math.min(readKpUiNumber(node, 'height', KP_UI_MAP_HEIGHT, scope), Math.max(200, width * 0.9))
  )
  const places = readKpUiPlaces(node, scope)
  const points = places.map((place) => projectKpUiPlace(place.lat, place.lng))
  const [moved, setMoved] = useState<KpUiMapView | null>(null)
  const view = moved ?? fitKpUiMapView(points, width, height)
  const stops: Stop[] = places.map((place, order) => ({
    ...place,
    order,
    at: kpUiMapToScreen(view, width, height, points[order] ?? { x: 0, y: 0 })
  }))
  const picked = stops.find((stop) => isPicked(stop, value)) ?? null

  // A stop picked elsewhere, beyond the edge of a view the reader has moved, is brought into it.
  const [shown, setShown] = useState<string | null>(picked?.id ?? null)
  if (shown !== (picked?.id ?? null)) {
    setShown(picked?.id ?? null)
    const point = picked ? points[picked.order] : undefined
    if (moved && point) {
      setMoved(revealKpUiMapPoint(moved, width, height, point))
    }
  }

  const latest = useRef({ view, width, height })
  useLayoutEffect(() => {
    latest.current = { view, width, height }
  })
  useEffect(() => {
    const element = frame.current
    if (!element) {
      return
    }
    // Only a pinch or a held Command zooms, so scrolling past the map still scrolls the chat.
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) {
        return
      }
      event.preventDefault()
      const box = element.getBoundingClientRect()
      const now = latest.current
      const factor = Math.exp(-Math.max(-60, Math.min(60, event.deltaY)) / 120)
      setMoved(
        zoomKpUiMapAt(
          now.view,
          now.width,
          now.height,
          factor,
          event.clientX - box.left,
          event.clientY - box.top
        )
      )
    }
    element.addEventListener('wheel', onWheel, { passive: false })
    return () => element.removeEventListener('wheel', onWheel)
  }, [])

  const drag = useRef<{ x: number; y: number; view: KpUiMapView } | null>(null)
  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || (event.target instanceof Element && event.target.closest('button'))) {
      return
    }
    event.currentTarget.setPointerCapture(event.pointerId)
    drag.current = { x: event.clientX, y: event.clientY, view }
  }
  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const start = drag.current
    if (start) {
      setMoved(panKpUiMap(start.view, event.clientX - start.x, event.clientY - start.y))
    }
  }
  const onPointerEnd = () => {
    drag.current = null
  }
  const zoom = (factor: number) => setMoved(zoomKpUiMapAt(view, width, height, factor))

  const route = readKpUiFlag(node, 'route', scope) && stops.length > 1
  const labels = placeKpUiMapLabels(stops, picked?.id ?? null, { width, height }, route)
  const grid = kpUiMapGraticule(view, width, height)
  const bar = kpUiMapScaleBar(view)
  const kinds = [...new Set(places.map((place) => place.category))]
  const label = readKpUiText(node, 'label', scope, words)
  return (
    <div data-kp-ui="Map" className="flex min-w-0 flex-col gap-2">
      <div
        ref={frame}
        role="group"
        aria-label={label ?? t('components.native-chat.visualBlock.map', 'Map')}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
        onDoubleClick={(event) => {
          const box = event.currentTarget.getBoundingClientRect()
          setMoved(
            zoomKpUiMapAt(view, width, height, 2, event.clientX - box.left, event.clientY - box.top)
          )
        }}
        className="relative w-full cursor-grab touch-none overflow-hidden rounded-xl bg-(--kp-panel) select-none active:cursor-grabbing"
        style={{ height }}
      >
        <svg aria-hidden width={width} height={height} className="absolute inset-0 block">
          {grid.xs.map((x) => (
            <line key={`x${x}`} x1={x} x2={x} y1={0} y2={height} stroke={kpUiInk(7)} />
          ))}
          {grid.ys.map((y) => (
            <line key={`y${y}`} x1={0} x2={width} y1={y} y2={y} stroke={kpUiInk(7)} />
          ))}
          {route ? (
            <g fill="none" strokeLinecap="round" strokeLinejoin="round">
              <polyline
                points={stops.map(({ at }) => `${at.x},${at.y}`).join(' ')}
                stroke="var(--chat-canvas)"
                strokeWidth={6}
              />
              <polyline
                data-kp-ui-route
                points={stops.map(({ at }) => `${at.x},${at.y}`).join(' ')}
                stroke="var(--color-theme-accent)"
                strokeOpacity={0.6}
                strokeWidth={2.25}
              />
            </g>
          ) : null}
          {stops.map((stop) => {
            const on = stop.id === picked?.id
            const fill = kpUiPaintColor(kpUiMapCategoryPaint(stop.category))
            return (
              <g key={stop.id}>
                {on ? (
                  <circle
                    cx={stop.at.x}
                    cy={stop.at.y}
                    r={PICKED_PIN + 6}
                    fill={fill}
                    fillOpacity={0.18}
                  />
                ) : null}
                <circle
                  cx={stop.at.x}
                  cy={stop.at.y}
                  r={on ? PICKED_PIN : PIN}
                  fill={fill}
                  stroke="var(--chat-canvas)"
                  strokeWidth={2}
                />
                {route ? (
                  <text
                    x={stop.at.x}
                    y={stop.at.y + 3.4}
                    textAnchor="middle"
                    fontSize={on ? 10.5 : 9.5}
                    fontWeight={650}
                    fill="var(--chat-canvas)"
                    className="tabular-nums"
                  >
                    {stop.order + 1}
                  </text>
                ) : null}
              </g>
            )
          })}
          {stops.map((stop) => {
            const at = labels.get(stop.id)
            return at ? (
              <text
                key={stop.id}
                x={at.x}
                y={at.y}
                textAnchor={at.anchor}
                fontSize={LABEL}
                fontWeight={stop.id === picked?.id ? 650 : 500}
                fill={
                  stop.id === picked?.id
                    ? 'var(--chat-foreground-strong)'
                    : 'var(--chat-foreground)'
                }
                stroke="var(--kp-panel)"
                strokeWidth={3.5}
                strokeLinejoin="round"
                paintOrder="stroke"
              >
                {stop.label}
              </text>
            ) : null
          })}
          <g transform={`translate(${width - 12 - bar.pixels},${height - 12})`}>
            <line x1={0} x2={bar.pixels} y1={0} y2={0} stroke={kpUiInk(45)} strokeWidth={1.5} />
            <line x1={0} x2={0} y1={-4} y2={0} stroke={kpUiInk(45)} strokeWidth={1.5} />
            <line
              x1={bar.pixels}
              x2={bar.pixels}
              y1={-4}
              y2={0}
              stroke={kpUiInk(45)}
              strokeWidth={1.5}
            />
            <text
              x={bar.pixels / 2}
              y={-6}
              textAnchor="middle"
              fontSize={10}
              fill="var(--chat-foreground-faint)"
            >
              {bar.label}
            </text>
          </g>
        </svg>
        {stops.map((stop) => (
          <button
            key={stop.id}
            type="button"
            data-kp-ui-stop={stop.id}
            aria-pressed={stop.id === picked?.id}
            aria-label={`${stop.order + 1}. ${stop.label || stop.id}`}
            title={stop.label || undefined}
            onClick={() => setValue(stop.value)}
            className="absolute size-6 -translate-x-1/2 -translate-y-1/2 cursor-pointer rounded-full focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            style={{ left: stop.at.x, top: stop.at.y }}
          />
        ))}
        <div className="absolute top-2 right-2 flex flex-col gap-1">
          <ZoomButton
            label={t('components.native-chat.visualBlock.mapZoomIn', 'Zoom in')}
            onPress={() => zoom(STEP)}
          >
            <Plus aria-hidden />
          </ZoomButton>
          <ZoomButton
            label={t('components.native-chat.visualBlock.mapZoomOut', 'Zoom out')}
            onPress={() => zoom(1 / STEP)}
          >
            <Minus aria-hidden />
          </ZoomButton>
          <ZoomButton
            label={t('components.native-chat.visualBlock.mapFit', 'Show every stop')}
            onPress={() => setMoved(null)}
          >
            <Maximize2 aria-hidden />
          </ZoomButton>
        </div>
      </div>
      {kinds.length > 1 ? (
        <div className="flex flex-wrap gap-x-3 gap-y-1 text-2xs text-chat-foreground-faint">
          {kinds.map((kind) => (
            <span key={kind ?? ''} className="inline-flex items-center gap-1.5">
              <span
                aria-hidden
                className="size-2 rounded-full"
                style={{ background: kpUiPaintColor(kpUiMapCategoryPaint(kind)) }}
              />
              {kind ?? t('components.native-chat.visualBlock.mapOther', 'Other')}
            </span>
          ))}
        </div>
      ) : null}
    </div>
  )
}
