import { useMemo, type RefObject } from 'react'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import { BACKGROUND_COMMAND_OUTPUT_TAIL_BYTES } from '../../../../../../../shared/agent-session/background-tasks/background-command-output'
import { AgentWorkingSpinner } from '@/components/agent/status/AgentWorkingSpinner'
import type { BackgroundCommandOutputRead } from './use-background-command-output'

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** One line with every match of the search marked; the current match is the stronger mark. */
function MarkedLine({
  line,
  pattern,
  firstMatch,
  current
}: {
  line: string
  pattern: RegExp | null
  /** The index, among all matches, of this line's first one. */
  firstMatch: number
  current: number
}) {
  if (!pattern) {
    return <>{line || ' '}</>
  }
  const parts: React.ReactNode[] = []
  let at = 0
  let index = firstMatch
  for (const match of line.matchAll(pattern)) {
    const start = match.index ?? 0
    parts.push(line.slice(at, start))
    parts.push(
      <mark
        key={start}
        data-worker-dock-match={index === current ? 'current' : ''}
        className={cn(
          'rounded-[2px] text-inherit',
          index === current ? 'bg-status-warning/55' : 'bg-status-warning/25'
        )}
      >
        {match[0]}
      </mark>
    )
    at = start + match[0].length
    index += 1
  }
  parts.push(line.slice(at))
  return <>{parts}</>
}

export type WorkerDockOutputFind = {
  pattern: RegExp | null
  /** For each line, the index among all matches of its first one. */
  firsts: number[]
  matchCount: number
  /** The current match, or -1 with none. */
  shownMatch: number
}

/** Every match of the search across the output, so the current one can be marked and counted. */
export function useWorkerDockOutputFind(
  lines: string[],
  query: string,
  current: number
): WorkerDockOutputFind {
  const pattern = useMemo(() => (query ? new RegExp(escapeRegExp(query), 'gi') : null), [query])
  const counted = useMemo(() => {
    let total = 0
    const firsts = lines.map((line) => {
      const first = total
      total += pattern ? [...line.matchAll(pattern)].length : 0
      return first
    })
    return { firsts, total }
  }, [lines, pattern])
  return {
    pattern,
    firsts: counted.firsts,
    matchCount: counted.total,
    shownMatch: counted.total === 0 ? -1 : Math.min(current, counted.total - 1)
  }
}

/** The sheet's scrolling output, or what it is waiting for. */
export function WorkerDockCommandOutputLines({
  scrollerRef,
  read,
  lines,
  settled,
  failed,
  wrap,
  find,
  onFollowChange
}: {
  scrollerRef: RefObject<HTMLDivElement | null>
  read: BackgroundCommandOutputRead
  lines: string[]
  settled: boolean
  failed: boolean
  wrap: boolean
  find: WorkerDockOutputFind
  onFollowChange: (follow: boolean) => void
}) {
  const t = useTranslate()
  return (
    <div
      ref={scrollerRef}
      data-worker-dock-output=""
      tabIndex={0}
      className={cn(
        'scrollbar-sleek mx-2 min-h-0 flex-1 overflow-auto rounded-lg border border-chat-code-border bg-chat-code-surface px-2.5 py-2 font-mono text-xs leading-[1.55] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset',
        failed ? 'text-destructive' : 'text-chat-code-foreground'
      )}
      onScroll={(event) => {
        const element = event.currentTarget
        // Scrolling up to read stops following; back at the end it follows again.
        onFollowChange(element.scrollHeight - element.scrollTop - element.clientHeight < 8)
      }}
    >
      {lines.length === 0 ? (
        <div className="flex h-full min-h-24 flex-col items-center justify-center gap-1 font-sans text-xs text-muted-foreground">
          <span className="flex items-center gap-2">
            {!settled && read.status !== 'unavailable' ? <AgentWorkingSpinner quiet /> : null}
            {read.status === 'loading'
              ? t('components.native-chat.workerDock.outputLoading', 'Reading output…')
              : read.status === 'ready' && read.output.found
                ? settled
                  ? t('components.native-chat.workerDock.outputEmpty', 'No output')
                  : t('components.native-chat.workerDock.outputWaiting', 'Waiting for output…')
                : t(
                    'components.native-chat.workerDock.outputUnavailable',
                    'Output is not available for this command'
                  )}
          </span>
        </div>
      ) : (
        <>
          {read.status === 'ready' && read.output.truncated ? (
            <p className="mb-1 font-sans text-2xs text-muted-foreground">
              {t(
                'components.native-chat.workerDock.outputTruncated',
                'Showing the last {{size}} KB. Open in terminal for the rest.',
                { size: BACKGROUND_COMMAND_OUTPUT_TAIL_BYTES / 1024 }
              )}
            </p>
          ) : null}
          {lines.map((line, index) => (
            <span
              key={index}
              className={cn(
                'block min-h-[1.55em]',
                wrap ? 'whitespace-pre-wrap [overflow-wrap:anywhere]' : 'whitespace-pre'
              )}
            >
              <MarkedLine
                line={line}
                pattern={find.pattern}
                firstMatch={find.firsts[index] ?? 0}
                current={find.shownMatch}
              />
            </span>
          ))}
        </>
      )}
    </div>
  )
}
