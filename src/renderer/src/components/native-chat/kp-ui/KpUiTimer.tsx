import { useEffect, useState } from 'react'
import { Pause, Play, RotateCcw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { KpUiElementNode } from '../../../../../shared/kp-ui/document/kp-ui-document'
import {
  kpUiBoundCell,
  readKpUiFinite,
  readKpUiFlag,
  readKpUiText
} from '../../../../../shared/kp-ui/document/kp-ui-props'
import { useKpUiBlockScope } from './kp-ui-block-context'

type Status = 'idle' | 'running' | 'paused' | 'done'
/** `since` is when the current run began; null while nothing runs, so nothing is scheduled. */
type Run = { readonly status: Status; readonly base: number; readonly since: number | null }

const LONGEST_SECONDS = 7 * 86_400

/** `4:05`, or `1:04:05` from an hour on. */
export function kpUiClock(totalSeconds: number): string {
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = String(totalSeconds % 60).padStart(2, '0')
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, '0')}:${seconds}`
    : `${minutes}:${seconds}`
}

/**
 * Counts down from `seconds`, or up from zero without them. It wakes once a second while running
 * and not at all otherwise, and stops when it is unmounted.
 */
export function KpUiTimer({ node }: { node: KpUiElementNode }): React.JSX.Element {
  const t = useTranslate()
  const { scope, words, set } = useKpUiBlockScope()
  const seconds = readKpUiFinite(node, 'seconds', scope)
  const total =
    seconds !== null && seconds > 0 ? Math.round(Math.min(seconds, LONGEST_SECONDS)) * 1000 : null
  const [run, setRun] = useState<Run>(() =>
    readKpUiFlag(node, 'autostart', scope)
      ? { status: 'running', base: 0, since: Date.now() }
      : { status: 'idle', base: 0, since: null }
  )
  const [now, setNow] = useState(() => Date.now())
  const elapsed = run.base + (run.since === null ? 0 : Math.max(0, now - run.since))
  const left = total === null ? null : Math.max(0, total - elapsed)
  const cell = kpUiBoundCell(node)

  const move = (next: Run): void => {
    setRun(next)
    setNow(Date.now())
    if (cell !== null) {
      set({ [cell]: next.status })
    }
  }

  // A timer that starts by itself says so to its cell once, as pressing Start would.
  const [autostarted] = useState(run.status === 'running')
  useEffect(() => {
    if (autostarted && cell !== null) {
      set({ [cell]: 'running' })
    }
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- only the first drawing starts by itself.
  }, [])

  useEffect(() => {
    const since = run.since
    if (since === null) {
      return undefined
    }
    // Wake when the shown second turns, not on every frame.
    const wait = left === null ? 1000 - (elapsed % 1000) : left % 1000 || 1000
    const handle = setTimeout(() => {
      const at = Date.now()
      if (total !== null && run.base + (at - since) >= total) {
        move({ status: 'done', base: total, since: null })
      } else {
        setNow(at)
      }
    }, wait + 4)
    return () => clearTimeout(handle)
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- `move` is new each render; the run and the clock decide.
  }, [run, now, total])

  const shown = left === null ? Math.floor(elapsed / 1000) : Math.ceil(left / 1000)
  const running = run.status === 'running'
  const label = readKpUiText(node, 'label', scope, words)
  const start = (): void =>
    move(
      running
        ? { status: 'paused', base: elapsed, since: null }
        : {
            status: 'running',
            base: run.status === 'done' ? 0 : run.base,
            since: Date.now()
          }
    )
  const statusText = {
    idle: null,
    running: null,
    paused: t('components.native-chat.visualBlock.timerPaused', 'Paused'),
    done: t('components.native-chat.visualBlock.timerDone', 'Done')
  }[run.status]

  return (
    <div
      data-kp-ui="Timer"
      data-status={run.status}
      className="flex min-w-0 flex-col gap-2.5 rounded-xl bg-(--kp-lift) px-3.5 py-3"
    >
      <div className="flex min-w-0 items-center justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          {label ? (
            <span className="truncate text-2xs text-chat-foreground-faint">{label}</span>
          ) : null}
          <span
            role="timer"
            aria-live="off"
            className={cn(
              'text-(length:--kp-text-result) leading-[1.22] font-semibold tracking-[-0.02em] tabular-nums',
              run.status === 'done' ? 'text-theme-accent-ink' : 'text-chat-foreground-strong'
            )}
          >
            {kpUiClock(shown)}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <span aria-live="polite" className="text-2xs text-chat-foreground-faint">
            {statusText}
          </span>
          <Button
            type="button"
            size="visual"
            variant={running ? 'secondary' : 'theme-accent'}
            onClick={start}
          >
            {running ? <Pause aria-hidden /> : <Play aria-hidden />}
            {running
              ? t('components.native-chat.visualBlock.timerPause', 'Pause')
              : run.status === 'paused'
                ? t('components.native-chat.visualBlock.timerResume', 'Resume')
                : t('components.native-chat.visualBlock.timerStart', 'Start')}
          </Button>
          <Button
            type="button"
            size="visual"
            variant="ghost"
            disabled={run.status === 'idle'}
            aria-label={t('components.native-chat.visualBlock.timerReset', 'Reset')}
            onClick={() => move({ status: 'idle', base: 0, since: null })}
          >
            <RotateCcw aria-hidden />
          </Button>
        </div>
      </div>
      {total === null ? null : (
        <div className="h-1 overflow-hidden rounded-full bg-foreground/8">
          <div
            className="h-full origin-left rounded-full bg-theme-accent-fill transition-transform duration-300 motion-reduce:transition-none"
            style={{ transform: `scaleX(${Math.min(1, elapsed / total)})` }}
          />
        </div>
      )}
    </div>
  )
}
