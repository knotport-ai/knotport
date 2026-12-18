import { useContext, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useAppStore } from '@/store/index'
import { useTranslate } from '@/i18n/use-translate'
import {
  showHolidayDecorations,
  type HolidayDecorations
} from '../../../../../../shared/settings/holiday-decorations'
import { ComposerFloatSlotContext } from './composer-float-slot'
import { ComposerRoofContext, ComposerRoofHostContext } from './composer-roof'
import { alignHolidayLoops, useComposerRoofGlide } from './use-composer-roof-glide'
import './composer-holiday.css'

const flakeConfigs = [
  { left: 6, size: 4, dur: 5.2, delay: -1.1, sway: 9, op: 0.82 },
  { left: 15, size: 9, dur: 6.8, delay: -3.2, sway: -8, op: 0.72, star: true },
  { left: 25, size: 3.5, dur: 4.9, delay: -0.4, sway: 7, op: 0.65 },
  { left: 36, size: 4.5, dur: 6.1, delay: -4.1, sway: -10, op: 0.78 },
  { left: 48, size: 3, dur: 5.6, delay: -2.2, sway: 6, op: 0.55 },
  { left: 59, size: 9, dur: 7, delay: -1.8, sway: -9, op: 0.7, star: true },
  { left: 70, size: 4, dur: 5, delay: -3.7, sway: 8, op: 0.8 },
  { left: 80, size: 3.5, dur: 6.4, delay: -0.9, sway: -7, op: 0.68 },
  { left: 89, size: 10, dur: 6.2, delay: -2.9, sway: 10, op: 0.76, star: true },
  { left: 95, size: 3.5, dur: 5.3, delay: -4.5, sway: -6, op: 0.72 }
].map(({ left, size, dur, delay, op, sway, star }) => ({
  left,
  star,
  style: {
    left: `${left}%`,
    width: size,
    height: size,
    fontSize: size,
    '--dur': `${dur}s`,
    '--delay': `${delay}s`,
    '--op': op,
    '--sway': `${sway}px`
  }
}))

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

function ComposerOrnaments() {
  const id = useId()
  return (
    <div aria-hidden="true" className="composer-ornaments">
      <div className="snow-sky">
        {flakeConfigs.map((f) => (
          <span key={f.left} className={f.star ? 'flake star' : 'flake'} style={f.style}>
            {f.star ? '❄︎' : null}
          </span>
        ))}
      </div>
      <div className="snow-rim">
        <svg viewBox="0 0 700 12" preserveAspectRatio="none">
          <defs>
            <linearGradient id={`${id}driftGrad`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--holiday-drift-top)" />
              <stop offset="100%" stopColor="var(--holiday-drift-bot)" />
            </linearGradient>
          </defs>
          <path
            d="M0,9 C24,3 64,2 108,6 C158,10 210,2 268,5 C326,8 386,2 444,5 C504,8 564,2 620,5 C656,7 682,4 700,9 L700,12 L0,12 Z"
            fill={`url(#${id}driftGrad)`}
          />
        </svg>
      </div>

      <div className="santa-hat">
        <svg viewBox="0 0 48 44" fill="none">
          <defs>
            <linearGradient
              id={`${id}hatRed`}
              x1="8"
              y1="4"
              x2="36"
              y2="30"
              gradientUnits="userSpaceOnUse"
            >
              <stop offset="0%" stopColor="var(--holiday-scarlet)" />
              <stop offset="100%" stopColor="var(--holiday-hat-shadow)" />
            </linearGradient>
            <linearGradient
              id={`${id}hatFur`}
              x1="4"
              y1="24"
              x2="30"
              y2="36"
              gradientUnits="userSpaceOnUse"
            >
              <stop offset="0%" stopColor="var(--holiday-fur)" />
              <stop offset="100%" stopColor="var(--holiday-fur-shadow)" />
            </linearGradient>
          </defs>
          <path
            d="M9 28 C10 13 21 5 33 10 C37 12 39 16 38 21 C34 17 29 17 26 24 Z"
            fill={`url(#${id}hatRed)`}
          />
          <path
            d="M13 22 C15 14 21 10 27 11"
            stroke="var(--holiday-hat-highlight)"
            strokeWidth="2"
            strokeLinecap="round"
          />
          <rect
            x="5"
            y="24"
            width="26"
            height="8"
            rx="4"
            transform="rotate(-8 5 24)"
            fill={`url(#${id}hatFur)`}
          />
          <circle className="santa-pom" cx="38.5" cy="21.5" r="4.6" fill={`url(#${id}hatFur)`} />
        </svg>
      </div>

      <div className="right-ornament">
        <svg viewBox="0 0 48 40" fill="none">
          <path
            d="M23 16 C16 11 9 11 5 16 C9 17 10 20 8 23 C13 23 18 22 23 18 Z"
            fill="var(--holiday-holly)"
          />
          <path
            d="M23 16 C15 14 10 15 7 17"
            stroke="var(--holiday-leaf-vein)"
            strokeOpacity="0.45"
            strokeWidth="1.2"
            strokeLinecap="round"
          />
          <path
            d="M24 16 C31 9 39 9 43 14 C39 16 39 19 41 22 C35 22 29 21 24 18 Z"
            fill="var(--holiday-holly-shadow)"
          />
          <path
            d="M25 16 C32 13 37 13 40 15"
            stroke="var(--holiday-leaf-vein)"
            strokeOpacity="0.4"
            strokeWidth="1.2"
            strokeLinecap="round"
          />

          <g className="bell-swing">
            <path
              d="M19 23 C19 19 22 17 24 17 C26 17 29 19 29 23 L31 28 H17 L19 23 Z"
              fill="var(--holiday-bell)"
            />
            <path
              d="M21 20 C21.5 18.5 23 18 24 18"
              stroke="var(--holiday-bell-highlight)"
              strokeWidth="1.4"
              strokeLinecap="round"
            />
            <circle cx="24" cy="29.5" r="2.2" fill="var(--holiday-clapper)" />
          </g>

          <circle cx="21.5" cy="16.5" r="3" fill="var(--holiday-scarlet)" />
          <circle cx="26.5" cy="16.5" r="3" fill="var(--holiday-berry-shadow)" />
          <circle cx="24" cy="13.8" r="2.8" fill="var(--holiday-berry-light)" />
          <circle cx="20.7" cy="15.7" r="0.8" fill="var(--holiday-berry-shine)" />
          <circle cx="23.4" cy="13" r="0.8" fill="var(--holiday-berry-highlight)" />
        </svg>
      </div>
    </div>
  )
}

/** The sky band above a composer card. Its roof rests on the card, and rides up onto a menu while
 *  one is open over the band (see composer-roof.ts), so the menu stays as close to the card as it
 *  sits with no band. The chat may float one pill in the sky (see composer-float-slot.tsx); a menu
 *  open over the band takes the sky, so the pill yields while one shows. */
export function ComposerHolidayDecoration() {
  const t = useTranslate()
  const mode = useAppStore((state) => state.settings?.holidayDecorations ?? 'auto')
  const updateSettings = useAppStore((state) => state.updateSettings)
  const enabled = useHolidaySeason(mode)
  const host = useContext(ComposerRoofHostContext)
  const follow = useContext(ComposerRoofContext)?.follow
  const attachFloat = useContext(ComposerFloatSlotContext)?.attach
  const band = useRef<HTMLDivElement>(null)
  const layer = useRef<HTMLDivElement>(null)
  const float = useRef<HTMLDivElement>(null)
  useComposerRoofGlide(band, layer, host, follow)
  useLayoutEffect(() => alignHolidayLoops(layer.current), [host, enabled])
  useLayoutEffect(
    () => (float.current && attachFloat ? attachFloat(float.current) : undefined),
    [attachFloat]
  )
  const label = enabled
    ? t('holiday.disable', 'Turn off holiday decorations')
    : t('holiday.enable', 'Turn on holiday decorations')
  const roof = (
    <div ref={layer} className="composer-roof" data-roof-riding={host ? '' : undefined}>
      {enabled && <ComposerOrnaments />}
      <button
        type="button"
        className="snowflake-toggle"
        aria-pressed={enabled}
        aria-label={label}
        title={label}
        // Keep focus (and an open menu's keyboard) in the composer.
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => void updateSettings({ holidayDecorations: enabled ? 'off' : 'on' })}
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.9"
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
      </button>
    </div>
  )
  return (
    <div ref={band} className="composer-holiday" data-composer-roof-band="">
      {host ? createPortal(roof, host) : roof}
      <div
        ref={float}
        className="composer-float-slot"
        data-composer-float-slot=""
        data-composer-float-yield={host ? '' : undefined}
      />
    </div>
  )
}
