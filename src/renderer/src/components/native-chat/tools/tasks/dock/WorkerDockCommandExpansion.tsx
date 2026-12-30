import { BusyButtonContent } from '@/components/ui/BusyButtonLabel'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Check, Copy, PanelRight, Square, SquareTerminal } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { formatNativeChatDuration } from '../../../../../../../shared/native-chat/transcript/turns/native-chat-turn-status'
import type { BackgroundCommandOutput } from '../../../../../../../shared/agent-session/background-tasks/background-command-output'
import type { WorkerDockRowView } from './WorkerDockRow'
import { workerDockCanStop } from './worker-dock-stop-check'
import { useWorkerDockCommandDetail } from './use-worker-dock-command-detail'
import {
  useBackgroundCommandOutput,
  type BackgroundCommandOutputRead
} from './use-background-command-output'
import { openWorkerDockCommandTerminal } from './worker-dock-command-terminal'
import {
  workerDockCommandSettled,
  type WorkerDockCommandScope
} from './worker-dock-command-context'
import { AgentWorkingSpinner } from '@/components/agent/status/AgentWorkingSpinner'

/** Lines of output an open row shows; more offers the full output. */
export const WORKER_DOCK_TAIL_LINES = 6

/** Copied, for a moment, after a write the clipboard took. */
export function useCopiedFlag(): [boolean, (write: () => Promise<boolean>) => void] {
  const [copied, setCopied] = useState(false)
  const reset = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(
    () => () => {
      if (reset.current) {
        clearTimeout(reset.current)
      }
    },
    []
  )
  const run = useCallback((write: () => Promise<boolean>) => {
    void write()
      .then((wrote) => {
        if (!wrote) {
          return
        }
        setCopied(true)
        if (reset.current) {
          clearTimeout(reset.current)
        }
        reset.current = setTimeout(() => setCopied(false), 1500)
      })
      // The clipboard can refuse while the window is unfocused.
      .catch(() => {})
  }, [])
  return [copied, run]
}

export async function writeClipboard(text: string): Promise<boolean> {
  await window.api.ui.writeClipboardText(text)
  return true
}

/** The command as the dock can show it: the exact text when the host credits this reader (only
 *  where `credited` asks for that read), the command from the call that started it, or the row's
 *  preview (which has no Copy). */
export function useWorkerDockCommandText(
  row: WorkerDockRowView,
  scope: WorkerDockCommandScope,
  output: BackgroundCommandOutput | null,
  credited: boolean
): { text: string; exact: boolean; copy: (() => Promise<boolean>) | null } {
  // Read once, when the surface opens: a row held without its tuple never asks for credit.
  const detail = useWorkerDockCommandDetail(
    credited ? row : { ...row, commandDetail: undefined },
    scope.sessionId,
    scope.target
  )
  if (detail.exact !== null) {
    return { text: detail.exact, exact: true, copy: detail.copy }
  }
  const command = output?.command ?? null
  return command
    ? { text: command, exact: true, copy: () => writeClipboard(command) }
    : { text: row.title || row.name, exact: false, copy: null }
}

export function workerDockOutputLines(text: string): string[] {
  return text === '' ? [] : text.split('\n')
}

/** The open row of a background command: its command, a live tail of its output and what can be
 *  done with it. Everything here is the row's own; the full output opens beside the chat. */
export function WorkerDockCommandExpansion({
  row,
  scope,
  pending,
  visible,
  onAction
}: {
  row: WorkerDockRowView
  scope: WorkerDockCommandScope
  pending: boolean
  visible: boolean
  onAction: (row: WorkerDockRowView, action: 'stop' | 'clear') => void
}) {
  const t = useTranslate()
  const locale = useIntlLocale()
  const settled = workerDockCommandSettled(row)
  const read = useBackgroundCommandOutput({
    target: scope.target,
    sessionId: scope.sessionId,
    taskId: row.providerId,
    live: !settled,
    enabled: visible
  })
  const output = read.status === 'ready' ? read.output : null
  const command = useWorkerDockCommandText(row, scope, output, false)
  const [commandCopied, copyCommand] = useCopiedFlag()
  const [outputCopied, copyOutput] = useCopiedFlag()
  const lines = workerDockOutputLines(output?.text ?? '')
  const shown = lines.slice(-WORKER_DOCK_TAIL_LINES)
  const earlier = lines.length - shown.length
  const more = earlier > 0 || Boolean(output?.truncated)
  const failed = row.state === 'failed' || row.state === 'unexpected'
  const started =
    row.startedAt === null
      ? null
      : new Date(row.startedAt).toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' })
  const ran =
    settled && row.startedAt !== null && row.changedAt !== null
      ? formatNativeChatDuration(Math.max(0, (row.changedAt - row.startedAt) / 1000))
      : null
  const meta = [
    started
      ? t('components.native-chat.workerDock.commandStarted', 'Started {{time}}', { time: started })
      : '',
    ran
      ? t('components.native-chat.workerDock.commandRan', 'Ran {{duration}}', { duration: ran })
      : '',
    more
      ? t('components.native-chat.workerDock.commandTailShown', 'Last {{count}} lines', {
          count: shown.length
        })
      : ''
  ].filter(Boolean)
  // Offered as soon as the output outgrows the tail.
  const canStop = workerDockCanStop(row)
  const fullOutput = (event: React.MouseEvent<HTMLElement>) =>
    scope.openFullOutput(row, event.currentTarget)
  return (
    <div data-worker-dock-command-body="" className="grid min-w-0 gap-1.5 pr-2 pb-2 pl-7">
      <div className="flex min-w-0 items-center gap-1.5 font-mono text-xs text-muted-foreground">
        <span aria-hidden="true" className="shrink-0 select-none">
          $
        </span>
        <span
          data-worker-dock-command-line=""
          className={cn('min-w-0 flex-1 truncate', command.exact && 'text-foreground')}
          title={command.text}
        >
          {command.text}
        </span>
        {command.copy ? (
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            className={cn('size-5 shrink-0', commandCopied && 'text-status-success')}
            aria-label={
              commandCopied
                ? t('components.native-chat.copyMessage.copied', 'Copied')
                : t('components.native-chat.workerDock.copyCommand', 'Copy command')
            }
            onClick={() => command.copy && copyCommand(command.copy)}
          >
            {commandCopied ? <Check /> : <Copy />}
          </Button>
        ) : null}
      </div>
      {meta.length || more ? (
        <p className="-mt-1 flex min-w-0 items-center gap-1 text-2xs text-muted-foreground tabular-nums">
          <span className="min-w-0 truncate">{meta.join(' · ')}</span>
          {more ? (
            <>
              <span aria-hidden="true">·</span>
              <button
                type="button"
                className="shrink-0 rounded-sm text-foreground underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                onClick={fullOutput}
              >
                {t('components.native-chat.workerDock.showFullOutput', 'Show full output')}
              </button>
            </>
          ) : null}
        </p>
      ) : null}
      <WorkerDockCommandTail read={read} lines={shown} failed={failed} settled={settled} />
      <div className="-ml-2 flex min-w-0 flex-wrap items-center gap-0.5">
        <Button
          type="button"
          variant="ghost"
          size="xs"
          disabled={!output?.text}
          className={cn(outputCopied && 'text-status-success')}
          onClick={() => output?.text && copyOutput(() => writeClipboard(output.text))}
        >
          {outputCopied ? <Check /> : <Copy />}
          {outputCopied
            ? t('components.native-chat.copyMessage.copied', 'Copied')
            : t('components.native-chat.workerDock.copyOutput', 'Copy output')}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          disabled={!output?.follow}
          title={
            output?.follow
              ? undefined
              : t(
                  'components.native-chat.workerDock.openInTerminalUnavailable',
                  'The agent named no output file for this command'
                )
          }
          onClick={(event) =>
            output?.follow &&
            openWorkerDockCommandTerminal(event.currentTarget, output.follow, row.title || row.name)
          }
        >
          <SquareTerminal />
          {t('components.native-chat.workerDock.openInTerminal', 'Open in terminal')}
        </Button>
        <Button type="button" variant="ghost" size="xs" onClick={fullOutput}>
          <PanelRight />
          {t('components.native-chat.workerDock.fullOutput', 'Full output')}
        </Button>
        <span className="flex-1" />
        {canStop ? (
          <Button
            type="button"
            variant="outline"
            size="xs"
            aria-disabled={pending}
            onClick={() => !pending && onAction(row, 'stop')}
          >
            <BusyButtonContent
              busy={pending}
              busyLabel={t('components.native-chat.workerDock.stopping', 'Stopping…')}
              iconOnly={false}
            >
              <Square className="fill-current" />
              {t('components.native-chat.workerDock.stop', 'Stop')}
            </BusyButtonContent>
          </Button>
        ) : settled ? (
          <Button type="button" variant="ghost" size="xs" onClick={() => scope.clear(row)}>
            {t('components.native-chat.workerDock.clear', 'Clear')}
          </Button>
        ) : null}
      </div>
    </div>
  )
}

function WorkerDockCommandTail({
  read,
  lines,
  failed,
  settled
}: {
  read: BackgroundCommandOutputRead
  lines: string[]
  failed: boolean
  settled: boolean
}) {
  const t = useTranslate()
  if (read.status !== 'ready' || lines.length === 0) {
    const waiting =
      !settled && (read.status === 'loading' || (read.status === 'ready' && read.output.found))
    return (
      <div
        data-worker-dock-command-tail="empty"
        className="flex h-8 min-w-0 items-center gap-2 rounded-md bg-chat-code-surface px-2 text-xs text-muted-foreground"
      >
        {waiting ? <AgentWorkingSpinner quiet /> : null}
        <span className="min-w-0 truncate">
          {read.status === 'loading'
            ? t('components.native-chat.workerDock.outputLoading', 'Reading output…')
            : waiting
              ? t('components.native-chat.workerDock.outputWaiting', 'Waiting for output…')
              : read.status === 'ready' && read.output.found
                ? t('components.native-chat.workerDock.outputEmpty', 'No output')
                : t(
                    'components.native-chat.workerDock.outputUnavailable',
                    'Output is not available for this command'
                  )}
        </span>
      </div>
    )
  }
  return (
    <div
      data-worker-dock-command-tail=""
      className={cn(
        'min-w-0 overflow-hidden rounded-md bg-chat-code-surface px-2 py-1.5 font-mono text-xs leading-[1.55]',
        failed ? 'text-destructive' : 'text-chat-code-foreground'
      )}
    >
      {lines.map((line, index) => (
        <span key={index} className="block min-h-[1.55em] truncate whitespace-pre" title={line}>
          {line}
        </span>
      ))}
    </div>
  )
}
