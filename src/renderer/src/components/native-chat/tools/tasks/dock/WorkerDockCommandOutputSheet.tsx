import { BusyButtonContent } from '@/components/ui/BusyButtonLabel'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowDownToLine,
  Check,
  Copy,
  Search,
  Square,
  SquareTerminal,
  WrapText,
  X
} from 'lucide-react'
import { Sheet, SheetClose, SheetContent, SheetTitle } from '@/components/ui/sheet'
import { PortalContainerContext } from '@/components/ui/portal-container-context'
import { Button, buttonVariants } from '@/components/ui/button'
import { StatusBadge } from '@/components/ui/status-badge'
import { useScrollFollow } from '@/lib/list-interaction/use-scroll-follow'
import { cn } from '@/lib/class-names'
import { isImeOwnedKeyboardEvent } from '@/lib/text-input/ime/ime-composition-keyboard-event'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { formatNativeChatDuration } from '../../../../../../../shared/native-chat/transcript/turns/native-chat-turn-status'
import type { WorkerDockRowView } from './WorkerDockRow'
import { WorkerDockGlyph } from './WorkerDockGlyph'
import { workerDockGlyph } from './worker-dock-card-order'
import { WorkerDockCommandBlock } from './WorkerDockCommandBlock'
import { workerDockCanStop } from './worker-dock-stop-check'
import { useBackgroundCommandOutput } from './use-background-command-output'
import { openWorkerDockCommandTerminal } from './worker-dock-command-terminal'
import {
  workerDockCommandSettled,
  type WorkerDockCommandScope
} from './worker-dock-command-context'
import {
  useCopiedFlag,
  useWorkerDockCommandText,
  workerDockOutputLines,
  writeClipboard
} from './WorkerDockCommandExpansion'
import {
  WorkerDockCommandOutputLines,
  useWorkerDockOutputFind
} from './WorkerDockCommandOutputLines'

/** A background command's whole output (the end of its file) beside the chat, which stays usable:
 *  find with a match count, follow the end while it runs, wrap long lines and copy. */
export function WorkerDockCommandOutputSheet({
  row,
  scope,
  container,
  pending,
  onAction,
  onClose
}: {
  row: WorkerDockRowView
  scope: WorkerDockCommandScope
  /** The chat's own panel, so the sheet covers only the chat it belongs to. */
  container: HTMLElement | null
  pending: boolean
  onAction: (row: WorkerDockRowView, action: 'stop' | 'clear') => void
  onClose: () => void
}) {
  const t = useTranslate()
  const locale = useIntlLocale()
  const settled = workerDockCommandSettled(row)
  const read = useBackgroundCommandOutput({
    target: scope.target,
    sessionId: scope.sessionId,
    taskId: row.providerId,
    live: !settled,
    enabled: true
  })
  const output = read.status === 'ready' ? read.output : null
  const command = useWorkerDockCommandText(row, scope, output, true)
  const lines = useMemo(() => workerDockOutputLines(output?.text ?? ''), [output?.text])
  const [query, setQuery] = useState('')
  const [current, setCurrent] = useState(0)
  const [follow, setFollow] = useState(true)
  const [wrap, setWrap] = useState(false)
  const [copied, copy] = useCopiedFlag()
  const scroller = useRef<HTMLDivElement>(null)
  const find = useWorkerDockOutputFind(lines, query, current)
  const { pattern, matchCount, shownMatch } = find
  const scroll = useScrollFollow({
    scrollRef: scroller,
    threadKey: row.providerId,
    active: !pattern,
    onChange: setFollow
  })
  // A search owns navigation while it is active.
  useLayoutEffect(() => {
    const element = scroller.current
    if (!element) {
      return
    }
    if (pattern && shownMatch >= 0) {
      element
        .querySelector('[data-worker-dock-match="current"]')
        ?.scrollIntoView({ block: 'nearest' })
    }
  }, [lines, pattern, shownMatch])
  const failed = row.state === 'failed' || row.state === 'unexpected'
  const started =
    row.startedAt === null
      ? null
      : new Date(row.startedAt).toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' })
  const elapsed =
    row.startedAt !== null && row.changedAt !== null && settled
      ? formatNativeChatDuration(Math.max(0, (row.changedAt - row.startedAt) / 1000))
      : null
  const canStop = workerDockCanStop(row)
  const stateLabel = failed
    ? t('components.native-chat.workerDock.commandFailed', 'Failed')
    : settled
      ? t('components.native-chat.workerDock.commandFinished', 'Finished')
      : t('components.native-chat.workerDock.commandRunning', 'Running')
  const step = (by: number) =>
    matchCount > 0 &&
    setCurrent((((Math.max(shownMatch, 0) + by) % matchCount) + matchCount) % matchCount)
  return (
    <PortalContainerContext.Provider value={container}>
      <Sheet
        open
        modal={false}
        onOpenChange={(open) => {
          if (!open) {
            onClose()
          }
        }}
      >
        <SheetContent
          side="right"
          showCloseButton={false}
          aria-describedby={undefined}
          data-worker-dock-output-sheet=""
          // The chat beside it stays in use, so a press there leaves the sheet open.
          onInteractOutside={(event) => event.preventDefault()}
          // Focus lands on the sheet itself, not its first control, so nothing looks pressed.
          onOpenAutoFocus={(event) => {
            event.preventDefault()
            if (event.currentTarget instanceof HTMLElement) {
              event.currentTarget.focus()
            }
          }}
          className={cn(
            'compact-type-scale absolute inset-y-2 right-2 h-auto w-[25rem] max-w-[calc(100%-1rem)] rounded-xl border sm:max-w-[calc(100%-1rem)]',
            container ? '' : 'fixed'
          )}
        >
          <div className="flex h-10 shrink-0 items-center gap-2 pr-2 pl-3.5">
            <WorkerDockGlyph glyph={workerDockGlyph(row)} />
            <SheetTitle className="min-w-0 flex-1 truncate text-sm font-semibold">
              {row.title || row.name}
            </SheetTitle>
            <SheetClose
              data-slot="sheet-close"
              className={buttonVariants({ variant: 'ghost', size: 'icon-xs' })}
              aria-label={t('components.native-chat.workerDock.closeOutput', 'Close')}
            >
              <X />
            </SheetClose>
          </div>
          <div className="-mt-1.5 flex shrink-0 items-center gap-1.5 px-3.5 pb-2.5">
            <StatusBadge tone={failed ? 'error' : settled ? 'success' : 'warning'} busy={!settled}>
              {stateLabel}
            </StatusBadge>
            {started ? (
              <span className="text-2xs text-muted-foreground tabular-nums">
                ·{' '}
                {elapsed
                  ? t(
                      'components.native-chat.workerDock.commandStartedRan',
                      'Started {{time}}, ran {{duration}}',
                      {
                        time: started,
                        duration: elapsed
                      }
                    )
                  : t('components.native-chat.workerDock.commandStarted', 'Started {{time}}', {
                      time: started
                    })}
              </span>
            ) : null}
          </div>
          <div className="grid shrink-0 gap-1 border-t border-modal-tonal-hairline px-3.5 py-2.5">
            <span className="text-2xs text-muted-foreground">
              {t('components.native-chat.workerDock.commandLabel', 'Command')}
            </span>
            <WorkerDockCommandBlock
              text={command.text}
              exact={command.copy !== null}
              onCopy={async () => (command.copy ? command.copy() : false)}
              className="max-h-20 text-xs leading-[1.55]"
              copyInside
            />
          </div>
          <div className="flex h-9 shrink-0 items-center gap-1 border-t border-modal-tonal-hairline pr-2 pl-3.5">
            <span className="text-xs font-semibold">
              {t('components.native-chat.workerDock.outputLabel', 'Output')}
            </span>
            {lines.length ? (
              <span className="text-2xs text-muted-foreground tabular-nums">
                {t('components.native-chat.workerDock.outputLines', '{{count}} lines', {
                  count: lines.length,
                  defaultValue_one: '1 line'
                })}
              </span>
            ) : null}
            <span className="flex-1" />
            <label
              className={cn(
                'flex h-6 w-32 min-w-0 items-center gap-1.5 rounded-md border border-input px-1.5 text-xs text-muted-foreground focus-within:ring-2 focus-within:ring-ring',
                lines.length === 0 && 'opacity-50'
              )}
            >
              <Search className="size-3 shrink-0" />
              <input
                type="search"
                value={query}
                disabled={lines.length === 0}
                placeholder={t('components.native-chat.workerDock.findInOutput', 'Find')}
                aria-label={t(
                  'components.native-chat.workerDock.findInOutputLabel',
                  'Find in output'
                )}
                className="min-w-0 flex-1 bg-transparent text-foreground outline-none placeholder:text-muted-foreground"
                onChange={(event) => {
                  setQuery(event.target.value)
                  setCurrent(0)
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !isImeOwnedKeyboardEvent(event)) {
                    event.preventDefault()
                    step(event.shiftKey ? -1 : 1)
                  }
                }}
              />
              {query ? (
                <span className="shrink-0 text-3xs tabular-nums">
                  {matchCount
                    ? t('components.native-chat.workerDock.findCount', '{{current}} of {{total}}', {
                        current: shownMatch + 1,
                        total: matchCount
                      })
                    : t('components.native-chat.workerDock.findNone', 'None')}
                </span>
              ) : null}
            </label>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              aria-pressed={follow && !settled}
              disabled={settled || lines.length === 0}
              className="aria-pressed:bg-modal-tonal-surface-active aria-pressed:text-foreground"
              onClick={follow ? scroll.pause : scroll.resume}
            >
              <ArrowDownToLine />
              {t('components.native-chat.workerDock.followOutput', 'Follow')}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-pressed={wrap}
              aria-label={t('components.native-chat.workerDock.wrapLines', 'Wrap lines')}
              disabled={lines.length === 0}
              className="aria-pressed:bg-modal-tonal-surface-active aria-pressed:text-foreground"
              onClick={() => setWrap((value) => !value)}
            >
              <WrapText />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label={
                copied
                  ? t('components.native-chat.copyMessage.copied', 'Copied')
                  : t('components.native-chat.workerDock.copyOutput', 'Copy output')
              }
              disabled={!output?.text}
              className={cn(copied && 'text-status-success')}
              onClick={() => output?.text && copy(() => writeClipboard(output.text))}
            >
              {copied ? <Check /> : <Copy />}
            </Button>
          </div>
          <WorkerDockCommandOutputLines
            scrollerRef={scroller}
            read={read}
            lines={lines}
            settled={settled}
            failed={failed}
            wrap={wrap}
            find={find}
          />
          <div className="flex h-12 shrink-0 items-center gap-1.5 px-2.5">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={!output?.follow}
              onClick={(event) =>
                output?.follow &&
                openWorkerDockCommandTerminal(
                  event.currentTarget,
                  output.follow,
                  row.title || row.name
                )
              }
            >
              <SquareTerminal />
              {t('components.native-chat.workerDock.openInTerminal', 'Open in terminal')}
            </Button>
            <span className="flex-1" />
            {canStop ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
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
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  scope.clear(row)
                  onClose()
                }}
              >
                {t('components.native-chat.workerDock.clear', 'Clear')}
              </Button>
            ) : null}
          </div>
        </SheetContent>
      </Sheet>
    </PortalContainerContext.Provider>
  )
}
