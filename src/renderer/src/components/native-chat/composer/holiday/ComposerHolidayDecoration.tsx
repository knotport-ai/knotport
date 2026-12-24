import { memo, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { useAppStore } from '@/store/index'
import { useWindowForegroundFocused } from '@/components/people/use-window-foreground-focused'
import { useTranslate } from '@/i18n/use-translate'
import {
  showHolidayDecorations,
  type HolidayDecorations
} from '../../../../../../shared/settings/holiday-decorations'
import {
  SNOWBANK_HEIGHT,
  SNOWBANK_RADIUS,
  snowbankGeometry,
  snowbankMask
} from './composer-snowbank'
import { rowLabelBoxes, snowfallMask } from './composer-snowfall-mask'
import './composer-holiday.css'

// Two sheets of snow, near and far. The flakes sit still on their sheet and the sheet alone moves: a loop per flake
// woke the main thread for every one of them, all day, while the app was idle.
type SnowSheet = 'near' | 'far'
const FLAKE_COUNTS: Record<SnowSheet, number> = { near: 20, far: 12 }

function sheetFlakes(sheet: SnowSheet): { key: number; style: React.CSSProperties }[] {
  const count = FLAKE_COUNTS[sheet]
  return Array.from({ length: count }, (_, index) => ({
    key: index,
    style: {
      // Uneven steps, so neither the columns nor the rows line up.
      left: `${(((index * 61) % 100) + ((index * 37) % 7) / 7 + (sheet === 'far' ? 3 : 0)).toFixed(2)}%`,
      top: `${((((index * 13) % count) / count + ((index * 7) % 5) / (5 * count)) * 100).toFixed(2)}%`,
      width: sheet === 'near' ? [2.5, 3, 3.5][index % 3] : 2,
      height: sheet === 'near' ? [2.5, 3, 3.5][index % 3] : 2,
      opacity: sheet === 'near' ? 0.62 + ((index * 23) % 4) * 0.08 : 0.5
    }
  }))
}

const SNOW_SHEETS = (['near', 'far'] as const).map((name) => ({ name, flakes: sheetFlakes(name) }))

function useWidth(): [React.RefObject<HTMLDivElement | null>, number] {
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    const element = ref.current
    if (!element) {
      return
    }
    if (typeof ResizeObserver === 'undefined') {
      setWidth(Math.round(element.getBoundingClientRect().width))
      return
    }
    // ResizeObserver fires after layout and before first paint without forcing synchronous layout.
    const observer = new ResizeObserver(([entry]) => {
      if (entry) {
        const next = Math.round(entry.contentRect.width)
        setWidth((prev) => (prev === next ? prev : next))
      }
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  return [ref, width]
}

/** Snow falling across the strip under the card. It passes behind the context row's labels and
 *  the switch: the snow is masked clear round each one, so a flake never shows between letters. */
const Snowfall = memo(function Snowfall(): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  const fallRef = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const snow = ref.current
    const fall = fallRef.current
    const holiday = snow?.closest('[data-composer-holiday]')
    if (!snow || !fall || !holiday) {
      return
    }
    const row = holiday.nextElementSibling?.matches('[data-composer-footer]')
      ? holiday.nextElementSibling
      : null
    const update = () => {
      const labels = row ? rowLabelBoxes(row) : []
      const toggle = holiday.querySelector('.snowflake-toggle svg')
      if (toggle) {
        labels.push(toggle.getBoundingClientRect())
      }
      // Set straight on the layer: re-measuring never re-renders the flakes.
      const mask = snowfallMask(snow.getBoundingClientRect(), labels)
      if (mask) {
        fall.style.setProperty('--holiday-row-mask', mask)
      } else {
        fall.style.removeProperty('--holiday-row-mask')
      }
    }
    if (typeof ResizeObserver === 'undefined') {
      update()
      return
    }
    // Labels move when the composer resizes, when an item appears or hides, or when its text or
    // font changes; initial ResizeObserver delivery runs before first paint without forced layout.
    const resize = new ResizeObserver(update)
    resize.observe(snow)
    const mutation = new MutationObserver(update)
    if (row) {
      resize.observe(row)
      mutation.observe(row, { subtree: true, childList: true, characterData: true })
    }
    let live = true
    void document.fonts?.ready.then(() => live && update())
    return () => {
      live = false
      resize.disconnect()
      mutation.disconnect()
    }
  }, [])
  return (
    <div ref={ref} aria-hidden="true" className="composer-snow">
      <div ref={fallRef} className="snow-fall">
        {SNOW_SHEETS.map((sheet) => (
          <div key={sheet.name} className="snow-sheet" data-snow-sheet={sheet.name}>
            {sheet.flakes.map((flake) => (
              <span key={flake.key} className="flake" style={flake.style} />
            ))}
          </div>
        ))}
      </div>
    </div>
  )
})

/** The snowbank, drawn for the card's width inside the card's own bottom contour. */
const Snowbank = memo(function Snowbank(): React.JSX.Element {
  const id = useId()
  const [ref, width] = useWidth()
  const geometry = useMemo(() => (width > 0 ? snowbankGeometry(width) : null), [width])
  const mask = geometry && snowbankMask(geometry)
  return (
    <div ref={ref} aria-hidden="true" className="composer-snowbank">
      {geometry && mask && (
        <div className="snowbank">
          <svg
            className="snowbank-art"
            width={geometry.width}
            height={SNOWBANK_HEIGHT}
            viewBox={`0 0 ${geometry.width} ${SNOWBANK_HEIGHT}`}
          >
            <defs>
              <linearGradient
                id={`${id}body`}
                x1="0"
                y1="0"
                x2="0"
                y2={SNOWBANK_HEIGHT}
                gradientUnits="userSpaceOnUse"
              >
                <stop offset="0.2" stopColor="var(--holiday-bank-crest)" />
                <stop offset="0.6" stopColor="var(--holiday-bank-body)" />
                <stop offset="1" stopColor="var(--holiday-bank-deep)" />
              </linearGradient>
              <clipPath id={`${id}snow`}>
                <path d={geometry.body} />
              </clipPath>
              {/* The crest's lines fade as each corner thins, so the snow melts into the outline. */}
              <linearGradient
                id={`${id}fade`}
                x1="0"
                y1="0"
                x2={geometry.width}
                y2="0"
                gradientUnits="userSpaceOnUse"
              >
                {fadeStops(geometry.width).map(([offset, opacity]) => (
                  <stop
                    key={offset}
                    offset={offset}
                    stopColor="var(--holiday-bank-mask)"
                    stopOpacity={opacity}
                  />
                ))}
              </linearGradient>
              <mask id={`${id}ends`} maskUnits="userSpaceOnUse">
                <rect width={geometry.width} height={SNOWBANK_HEIGHT} fill={`url(#${id}fade)`} />
              </mask>
            </defs>
            <path d={geometry.body} fill={`url(#${id}body)`} />
            <g mask={`url(#${id}ends)`} fill="none" strokeLinecap="round" strokeLinejoin="round">
              <path
                d={geometry.crest}
                transform="translate(0 1)"
                clipPath={`url(#${id}snow)`}
                stroke="var(--holiday-bank-highlight)"
                strokeWidth="1.3"
              />
              <path d={geometry.crest} stroke="var(--holiday-bank-edge)" strokeWidth="0.8" />
            </g>
          </svg>
          <div className="snowbank-glow" style={{ maskImage: mask, WebkitMaskImage: mask }}>
            <div className="snowbank-shimmer" />
          </div>
          <div className="snowbank-sparkle">
            {/* Every other glint, so the two halves twinkle in turn; the wisps ride with the second. */}
            {[0, 1].map((half) => (
              <div key={half} className="snowbank-glints" data-glints={half}>
                {geometry.glints
                  .filter((_, index) => index % 2 === half)
                  .map((glint) => (
                    <span
                      key={`glint-${glint.x}`}
                      className="snowbank-glint"
                      style={{ left: glint.x, top: glint.y }}
                    />
                  ))}
                {half === 1 &&
                  geometry.peaks.map((peak) => (
                    <span
                      key={`drift-${peak.x}`}
                      className="snowbank-drift"
                      style={{ left: peak.x - 6, top: peak.y - 1 }}
                    />
                  ))}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
})

/** Full strength along the straight edge, fading out over each corner arc. */
function fadeStops(width: number): [number, number][] {
  const at = (x: number): number => Math.round((x / width) * 10_000) / 10_000
  return [
    [0, 0],
    [at(SNOWBANK_RADIUS * 0.3), 0.15],
    [at(SNOWBANK_RADIUS), 1],
    [at(width - SNOWBANK_RADIUS), 1],
    [at(width - SNOWBANK_RADIUS * 0.3), 0.15],
    [1, 0]
  ]
}

function useHolidaySeason(mode: HolidayDecorations) {
  const [today, setToday] = useState(() => new Date())
  useEffect(() => {
    if (mode !== 'auto') {
      return
    }
    const now = new Date()
    if (now.toDateString() !== today.toDateString()) {
      setToday(now)
    }
    const nextDay = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
    const refresh = () => setToday(new Date())
    const timer = window.setTimeout(refresh, nextDay.getTime() - now.getTime())
    window.addEventListener('focus', refresh)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('focus', refresh)
    }
  }, [today, mode])
  return showHolidayDecorations(mode, today)
}

function useHolidaySwitch(): { enabled: boolean; label: string; toggle: () => void } {
  const t = useTranslate()
  const mode = useAppStore((state) => state.settings?.holidayDecorations ?? 'auto')
  const updateSettings = useAppStore((state) => state.updateSettings)
  const enabled = useHolidaySeason(mode)
  return {
    enabled,
    label: enabled
      ? t('holiday.disable', 'Turn off holiday decorations')
      : t('holiday.enable', 'Turn on holiday decorations'),
    toggle: () => void updateSettings({ holidayDecorations: enabled ? 'off' : 'on' })
  }
}

function SnowflakeIcon(): React.JSX.Element {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <line x1="12" y1="2.5" x2="12" y2="21.5" />
      <line x1="3.8" y1="7.2" x2="20.2" y2="16.8" />
      <line x1="20.2" y1="7.2" x2="3.8" y2="16.8" />
      <polyline points="9.5 4.8 12 7.2 14.5 4.8" />
      <polyline points="9.5 19.2 12 16.8 14.5 19.2" />
      <polyline points="5.2 10.6 7.8 9.6 6.8 6.9" />
      <polyline points="18.8 13.4 16.2 14.4 17.2 17.1" />
      <polyline points="17.2 6.9 16.2 9.6 18.8 10.6" />
      <polyline points="6.8 17.1 7.8 14.4 5.2 13.4" />
    </svg>
  )
}

/** The snowflake switch as a composer tool, for composers with no context row to hold it. */
export function ComposerHolidayTool(): React.JSX.Element {
  const { enabled, label, toggle } = useHolidaySwitch()
  return (
    <Button
      type="button"
      variant="composer-icon"
      size="composer-icon"
      data-composer-holiday-tool=""
      aria-pressed={enabled}
      aria-label={label}
      title={label}
      // Keep focus (and an open menu's keyboard) in the composer.
      onMouseDown={(event) => event.preventDefault()}
      onClick={toggle}
    >
      <SnowflakeIcon />
    </Button>
  )
}

/** The holiday decorations under a composer card: a zero-height line on the card's bottom edge.
 *  A white and ice-blue snowbank has settled along the card's bottom rim, glinting, shimmering and
 *  losing wisps of snow to the wind; snow falls softly across the strip under the card (behind the
 *  context row's labels, which stay crisp and clickable); the snowflake switch sits at the far left
 *  of that row, beside its first item. Nothing above the card changes, so the transcript, its menus
 *  and prompts never make room for them, and only the switch takes the pointer.
 *
 *  With no context row there is no strip to snow on: the bank lies lower in the shallower padding,
 *  and the switch is a tool in the card's own row (ComposerHolidayTool). */
export function ComposerHolidayDecoration({
  contextRow = true
}: {
  contextRow?: boolean
}): React.JSX.Element {
  const { enabled, label, toggle } = useHolidaySwitch()
  const focused = useWindowForegroundFocused()
  return (
    <div
      className="composer-holiday"
      data-composer-holiday=""
      // Nobody watches the snow in a window behind others, so it holds still there. The chat's own working mark
      // holds it during a turn (composer-holiday.css).
      data-composer-holiday-still={focused ? undefined : ''}
      data-composer-holiday-low={contextRow ? undefined : ''}
    >
      {enabled && contextRow && <Snowfall />}
      {enabled && <Snowbank />}
      {contextRow && (
        <button
          type="button"
          className="snowflake-toggle"
          aria-pressed={enabled}
          aria-label={label}
          title={label}
          // Keep focus (and an open menu's keyboard) in the composer.
          onMouseDown={(event) => event.preventDefault()}
          onClick={toggle}
        >
          <SnowflakeIcon />
        </button>
      )}
    </div>
  )
}
