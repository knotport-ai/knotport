// An item's links as a single horizontal row of chips under its frozen title, so they stay in view
// while the owner reads and answers lower down. Each chip opens its link as its row in the full list
// would; any links that do not fit on the row go behind a right-side "+N" pill whose popover lists
// them as full rows.
import { FileText, GitPullRequest, Link2, Square } from 'lucide-react'
import { useMemo, useRef, useState } from 'react'
import { HoverCard, HoverCardContent, HoverCardTrigger } from '@/components/ui/hover-card'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { botTarget } from '@/lib/bot-hosts'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../../shared/bot-types'
import type { BotItemLinkView } from '../../../../../shared/bots/bot-items'
import {
  BOT_ITEM_LINK_ROWS,
  botItemLinkPage,
  botItemLinkRows,
  botItemWorkerRow,
  type BotItemLinkRow
} from '../../../../../shared/bots/bot-item-link-rows'
import { botItemLinkChipOrder } from '../../../../../shared/bots/bot-item-link-order'
import { BotAppBrandLogo } from '../apps/BotAppBrandLogo'
import {
  botChatTreeWorkerOpen,
  botChatTreeWorkerRunning,
  WorkerStateIcon
} from '../BotChatTreeWorkerRow'
import { useWorkerStop, WorkerActivityDetails } from '../WorkerActivityRow'
import { openBotItemFile, type BotItemFileContext } from './bot-item-file-open'
import { useLinkChipLayout } from './use-bot-item-link-chip-layout'
import { BotItemChipButton as ChipButton } from './BotItemChipButton'
import { BotItemGitHubChip as GitHubChip } from './BotItemGitHubChip'
import {
  BotItemLinkRowList,
  useBotItemFileContext,
  useLinearTitle,
  useOpenWeb
} from './BotItemLinks'
import { useBotItemPrWorkspacesVisible } from './use-bot-item-live-pr'
import { ItemAutomationChip } from './ItemAutomationChip'

export function BotItemLinkChips({
  bot,
  links,
  chat
}: {
  bot: Bot
  links: readonly BotItemLinkView[]
  /** The item's chat, as the overflow's worker rows name it. */
  chat: string
}): React.JSX.Element | null {
  // No links, no row, and nothing read for one.
  return links.length === 0 ? null : <LinkChips bot={bot} links={links} chat={chat} />
}

function LinkChips({
  bot,
  links,
  chat
}: {
  bot: Bot
  links: readonly BotItemLinkView[]
  chat: string
}): React.JSX.Element | null {
  const t = useTranslate()
  // Chips for the newest page only: an item holds up to 1,000 links, and one row shows far fewer.
  const rows = useMemo(
    () => botItemLinkChipOrder(botItemLinkPage(links, BOT_ITEM_LINK_ROWS).rows),
    [links]
  )
  const total = useMemo(() => botItemLinkRows(links).length, [links])
  useBotItemPrWorkspacesVisible(rows)
  const fileContext = useBotItemFileContext(bot)
  const rowRef = useRef<HTMLDivElement | null>(null)
  const listRef = useRef<HTMLUListElement | null>(null)
  const moreProbeRef = useRef<HTMLSpanElement | null>(null)
  const overflowRef = useRef<HTMLDivElement | null>(null)
  const suppressFocusTooltip = useRef(false)
  const [popoverOpen, setPopoverOpen] = useState(false)
  const [tooltipOpen, setTooltipOpen] = useState(false)
  const layout = useLinkChipLayout(rowRef, listRef, moreProbeRef, rows, total)
  const shown = Math.min(layout.shown, rows.length)
  const rest = Math.max(0, total - shown)
  const visibleKeys = useMemo(
    () => new Set(rows.slice(0, shown).map((row) => row.key)),
    [rows, shown]
  )
  const hiddenRows = useMemo(() => rows.slice(shown), [rows, shown])
  if (rows.length === 0) {
    return null
  }
  const isPopoverOpen = popoverOpen && rest > 0
  const moreLinksLabel =
    rest === 1
      ? t('bots.items.view.moreLinksOne', '{{count}} more link', { count: rest })
      : t('bots.items.view.moreLinks', '{{count}} more links', { count: rest })
  return (
    <div
      ref={rowRef}
      data-bot-item-links-row=""
      className="relative flex h-6 min-w-0 items-center gap-1"
    >
      {/* Strictly one horizontal row; chips that do not fit leave flex flow so they never crush the
          visible chips, stay measured at their natural width for live resize recovery, and sit in "+N". */}
      <ul
        ref={listRef}
        aria-label={t('bots.items.view.links', 'Links')}
        className="relative flex h-6 min-w-0 flex-1 flex-nowrap items-center gap-1 overflow-hidden"
      >
        {rows.map((row, index) => {
          const hidden = index >= shown
          const canTruncate = !hidden && index === shown - 1 && layout.truncateLast
          return (
            <li
              key={row.key}
              inert={hidden}
              aria-hidden={hidden || undefined}
              className={cn(
                hidden
                  ? 'pointer-events-none invisible absolute top-0 left-0 flex w-max shrink-0'
                  : canTruncate
                    ? 'flex min-w-0 max-w-full shrink'
                    : 'flex shrink-0'
              )}
            >
              <Chip bot={bot} chat={chat} row={row} fileContext={fileContext} />
            </li>
          )
        })}
      </ul>
      {total > 1 ? (
        // Reserves the widest "+N" badge width off-layout so measurement never oscillates on resize.
        <span
          ref={moreProbeRef}
          aria-hidden="true"
          className="pointer-events-none invisible absolute top-0 left-0 flex h-6 w-max shrink-0 items-center rounded-lg px-2 text-xs font-medium tabular-nums"
        >
          +{Math.max(1, total - 1)}
        </span>
      ) : null}
      {rest > 0 ? (
        <Popover
          open={isPopoverOpen}
          onOpenChange={(next) => {
            setPopoverOpen(next)
            if (next) {
              setTooltipOpen(false)
            }
          }}
        >
          <Tooltip
            open={tooltipOpen && !isPopoverOpen}
            onOpenChange={(next) => {
              if (next && suppressFocusTooltip.current) {
                return
              }
              setTooltipOpen(next)
            }}
          >
            <TooltipTrigger asChild>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  data-bot-item-links-overflow=""
                  aria-label={moreLinksLabel}
                  className="flex h-6 shrink-0 cursor-pointer select-none items-center rounded-lg border-0 bg-background/90 px-2 text-xs font-medium text-foreground/90 shadow-[0_1px_1px_rgba(15,23,42,0.05)] outline-none transition-colors hover:bg-background focus-visible:ring-2 focus-visible:ring-ring/50 data-[state=open]:bg-background dark:bg-muted/60 dark:shadow-[0_1px_2px_rgba(0,0,0,0.28)] dark:hover:bg-muted/85 dark:data-[state=open]:bg-muted/90"
                >
                  <span className="tabular-nums">+{rest}</span>
                </button>
              </PopoverTrigger>
            </TooltipTrigger>
            <TooltipContent side="bottom" align="end">
              {moreLinksLabel}
            </TooltipContent>
          </Tooltip>
          <PopoverContent
            side="bottom"
            align="end"
            sideOffset={6}
            collisionPadding={8}
            aria-label={moreLinksLabel}
            className="w-80 max-w-[calc(100vw-1rem)]"
            wheelScroll
            // The list takes focus, not its first row: a focused worker row opens its hover card over
            // the header. Tab goes on to the rows from here.
            onOpenAutoFocus={(event) => {
              event.preventDefault()
              overflowRef.current?.focus()
            }}
            onCloseAutoFocus={() => {
              suppressFocusTooltip.current = true
              queueMicrotask(() => {
                suppressFocusTooltip.current = false
              })
            }}
          >
            <div className="px-2.5 pt-2 pb-1 text-2xs font-medium text-muted-foreground">
              {moreLinksLabel}
            </div>
            <div
              ref={overflowRef}
              tabIndex={-1}
              className="scrollbar-sleek max-h-64 overflow-y-auto px-1 pb-1 outline-none"
            >
              <BotItemLinkRowList
                bot={bot}
                links={links}
                chat={chat}
                initialRows={hiddenRows}
                excludeKeys={visibleKeys}
                wrapTitle
                onActivate={() => setPopoverOpen(false)}
              />
            </div>
          </PopoverContent>
        </Popover>
      ) : null}
    </div>
  )
}

/** A worker, as its row in the full list offers it: open on click, its details card on hover or
 *  focus, and Stop beside its name while it runs. */
function WorkerChip({
  bot,
  chat,
  link
}: {
  bot: Bot
  chat: string
  link: Extract<BotItemLinkRow, { kind: 'worker' }>['link']
}): React.JSX.Element {
  const t = useTranslate()
  const worker = botItemWorkerRow(link)
  const open = botChatTreeWorkerOpen(bot, worker)
  const canStop = botChatTreeWorkerRunning(worker) && Boolean(worker.dispatchId)
  const { stopping, stop } = useWorkerStop(worker.dispatchId ?? '', botTarget(bot), worker.title)
  return (
    <HoverCard openDelay={400} closeDelay={100}>
      <div
        data-bot-item-worker-chip=""
        className="flex h-6 min-w-0 max-w-60 items-center rounded-lg border-0 bg-background/90 text-xs text-foreground/90 shadow-[0_1px_1px_rgba(15,23,42,0.05)] transition-colors hover:bg-background dark:bg-muted/60 dark:shadow-[0_1px_2px_rgba(0,0,0,0.28)] dark:hover:bg-muted/85"
      >
        <HoverCardTrigger asChild>
          <button
            type="button"
            disabled={!open}
            onClick={open}
            className="flex h-full min-w-0 items-center gap-1.5 rounded-lg px-2 outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:text-muted-foreground"
          >
            <span className="flex size-3.5 shrink-0 items-center justify-center">
              <WorkerStateIcon state={worker.state} />
            </span>
            <span className="min-w-0 truncate">{worker.title}</span>
          </button>
        </HoverCardTrigger>
        {canStop ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                aria-label={t('bots.activity.stopWorker', 'Stop {{value0}}', {
                  value0: worker.title
                })}
                disabled={stopping}
                onClick={stop}
                className="mr-0.5 flex size-5 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-foreground/10 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 disabled:opacity-50"
              >
                <Square className="size-2.5 fill-current" />
              </button>
            </TooltipTrigger>
            <TooltipContent side="bottom">{t('bots.activity.stop', 'Stop')}</TooltipContent>
          </Tooltip>
        ) : null}
      </div>
      <HoverCardContent side="bottom" align="start" variant="workspace-details">
        <WorkerActivityDetails
          title={worker.title}
          agent={worker.agent}
          summary={worker.summary}
          chat={chat}
          workspaceId={worker.worktreeId ?? null}
        />
      </HoverCardContent>
    </HoverCard>
  )
}

function Chip({
  bot,
  chat,
  row,
  fileContext
}: {
  bot: Bot
  chat: string
  row: BotItemLinkRow
  fileContext: BotItemFileContext | undefined
}): React.JSX.Element {
  const t = useTranslate()
  switch (row.kind) {
    case 'worker':
      return <WorkerChip bot={bot} chat={chat} link={row.link} />
    case 'github':
      return <GitHubChip row={row} />
    case 'server-pr':
      return (
        <ChipButton
          icon={<GitPullRequest className="size-3.5 text-muted-foreground" />}
          label={t('bots.items.link.serverPr', 'PR not shown for server work yet')}
          disabled
        />
      )
    case 'web':
      return <WebChip row={row} />
    case 'file':
      return <FileChip row={row} fileContext={fileContext} />
    case 'automation':
      return <ItemAutomationChip bot={bot} row={row} />
  }
}

function WebChip({ row }: { row: Extract<BotItemLinkRow, { kind: 'web' }> }): React.JSX.Element {
  const linearTitle = useLinearTitle(row.linear)
  const openWeb = useOpenWeb()
  return (
    <ChipButton
      icon={
        row.brand ? (
          <BotAppBrandLogo app={{ id: row.brand }} size="xs" />
        ) : (
          <Link2 className="size-3.5 text-muted-foreground" />
        )
      }
      label={linearTitle ?? row.title}
      labelMode={row.linear ? undefined : 'url'}
      suffix={linearTitle ? row.title : null}
      tip={row.tip}
      className="text-(--chat-link)"
      onClick={(event) => openWeb(row.url, event)}
    />
  )
}

function FileChip({
  row,
  fileContext
}: {
  row: Extract<BotItemLinkRow, { kind: 'file' }>
  fileContext: BotItemFileContext | undefined
}): React.JSX.Element {
  return (
    <ChipButton
      icon={<FileText className="size-3.5 text-muted-foreground" />}
      label={row.name}
      labelMode="path"
      tip={row.path}
      disabled={!fileContext}
      onClick={() => {
        if (fileContext) {
          void openBotItemFile(row.path, fileContext)
        }
      }}
    />
  )
}
