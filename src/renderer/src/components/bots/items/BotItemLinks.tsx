// An item's links, one row layout for all: workers as the Chats tab draws them, then PRs and issues with
// live state, other links, files. Every link opens on click or Enter: web links as the workspace card's
// linked PR does (the link setting's popover or browser), files in Knotport's editor, only from the bot's folder.
import { BotItemStatusGlyph } from './BotItemStatusGlyph'
import { FileText, GitPullRequest, Link2 } from 'lucide-react'
import { useContext, useMemo, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { HoverScrollText } from '@/components/hover-scroll-text'
import { NativeChatLinkPeek } from '@/components/native-chat/links/previews/NativeChatLinkPeek'
import { hasGitHubLinkPeek } from '@/components/native-chat/links/previews/NativeChatGitHubLinkPeek'
import { NativeChatLinkPeekContext } from '@/components/native-chat/links/previews/native-chat-link-peek-context'
import { getTaskPageGitHubWorkItemStateLabel } from '@/components/task-page/github/listing/task-page-github-work-item-status'
import type { Bot } from '../../../../../shared/bot-types'
import type { BotItemLinkView } from '../../../../../shared/bots/bot-items'
import { BotAppBrandLogo } from '../apps/BotAppBrandLogo'
import { BotChatTreeWorkerRow } from '../BotChatTreeWorkerRow'
import {
  BOT_ITEM_LINK_ROWS,
  botItemLinkPage,
  botItemWorkerRow,
  type BotItemGitHubRow,
  type BotItemLinkRow
} from '../../../../../shared/bots/bot-item-link-rows'
import { openBotItemFile, type BotItemFileContext } from './bot-item-file-open'
import { useBotItemLivePr } from './use-bot-item-live-pr'
import { itemAutomationLabel, useItemAutomation } from './ItemAutomationChip'
import {
  checksLabel,
  GITHUB_RETRY_KEY,
  useGitHubLinkPeekFallback
} from './bot-item-github-peek-content'
import {
  ciGlyph,
  gitHubIcon,
  LinkRow,
  MiddleTruncated,
  TitleWithLabel,
  useBotItemFileContext,
  useLinearTitle,
  useOpenWeb
} from './bot-item-link-row-primitives'

export { gitHubIcon, useBotItemFileContext, useLinearTitle, useOpenWeb }

function GitHubRow({
  row: hostRow,
  wrapTitle,
  onActivate
}: {
  row: BotItemGitHubRow
  wrapTitle?: boolean
  onActivate?: () => void
}): React.JSX.Element {
  const row = useBotItemLivePr(hostRow)
  const t = useTranslate()
  const openWeb = useOpenWeb()
  // Under the item page's chips, "+N" rows show the chips' GitHub card instead of the tooltip.
  const card = hasGitHubLinkPeek(useContext(NativeChatLinkPeekContext), row.url)
  const where = `${row.showRepo ? row.repo : ''}#${row.number}`
  const stateLabel = row.state
    ? getTaskPageGitHubWorkItemStateLabel({ type: row.type, state: row.state }, t)
    : null
  const tip = [
    stateLabel ?? t('bots.items.link.notRead', 'Not read yet'),
    checksLabel(t, row.checks),
    row.repo
  ]
    .filter(Boolean)
    .join(' · ')
  const name =
    row.title ??
    (row.type === 'pr'
      ? t('bots.items.link.pr', 'PR #{{number}}', {
          number: row.number
        })
      : t('bots.items.link.issue', 'Issue #{{number}}', {
          number: row.number
        }))
  const detailText = wrapTitle
    ? [row.title ? where : row.showRepo ? row.repo : null, stateLabel].filter(Boolean).join(' · ')
    : ''
  const fallback = useGitHubLinkPeekFallback(name, tip)
  const line = (
    <LinkRow
      icon={gitHubIcon(row)}
      titleLines={wrapTitle ? 2 : 1}
      title={
        wrapTitle ? (
          <span className={cn(!row.title && 'text-muted-foreground')}>{name}</span>
        ) : (
          <TitleWithLabel
            title={name}
            label={row.title ? where : row.showRepo ? row.repo : null}
            muted={!row.title}
          />
        )
      }
      detail={
        detailText ? (
          <span className="mt-0.5 block truncate text-2xs tabular-nums text-muted-foreground">
            {detailText}
          </span>
        ) : null
      }
      meta={ciGlyph(t, row)}
      metaClassName={wrapTitle ? 'mt-0.5 self-start' : 'self-center'}
      tip={card ? undefined : tip}
      onClick={(event) => {
        openWeb(row.url, event)
        onActivate?.()
      }}
    />
  )
  return card ? (
    // Beside the "+N" list, as a worker row's card opens, so it covers no other row.
    <NativeChatLinkPeek
      href={row.url}
      side="left"
      githubFallback={fallback.pending}
      githubFailedFallback={fallback.failed}
      retryKey={GITHUB_RETRY_KEY}
    >
      {line}
    </NativeChatLinkPeek>
  ) : (
    line
  )
}

function WebRow({
  row,
  wrapTitle,
  onActivate
}: {
  row: Extract<BotItemLinkRow, { kind: 'web' }>
  wrapTitle?: boolean
  onActivate?: () => void
}): React.JSX.Element {
  const linearTitle = useLinearTitle(row.linear)
  const openWeb = useOpenWeb()
  const detailText = wrapTitle
    ? linearTitle
      ? row.title
      : row.tip && row.tip !== row.title
        ? row.tip
        : null
    : null
  return (
    <LinkRow
      icon={
        row.brand ? (
          <BotAppBrandLogo app={{ id: row.brand }} size="xs" />
        ) : (
          <Link2 className="size-3.5 text-muted-foreground" />
        )
      }
      titleLines={wrapTitle ? 2 : 1}
      title={
        wrapTitle ? (
          (linearTitle ?? row.title)
        ) : linearTitle ? (
          <TitleWithLabel title={linearTitle} label={row.title} />
        ) : row.linear ? (
          <HoverScrollText>{row.title}</HoverScrollText>
        ) : (
          <MiddleTruncated text={row.title} />
        )
      }
      detail={
        detailText ? (
          <span className="mt-0.5 block truncate text-2xs text-muted-foreground">{detailText}</span>
        ) : null
      }
      tip={row.tip}
      onClick={(event) => {
        openWeb(row.url, event)
        onActivate?.()
      }}
    />
  )
}

function Row({
  bot,
  chat,
  row,
  fileContext,
  wrapTitle,
  onActivate
}: {
  bot: Bot
  chat: string
  row: BotItemLinkRow
  fileContext: BotItemFileContext | undefined
  wrapTitle?: boolean
  onActivate?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  switch (row.kind) {
    case 'worker':
      return (
        <BotChatTreeWorkerRow
          bot={bot}
          worker={botItemWorkerRow(row.link)}
          chat={chat}
          titleLines={wrapTitle ? 2 : 1}
          onActivate={onActivate}
        />
      )
    case 'github':
      return <GitHubRow row={row} wrapTitle={wrapTitle} onActivate={onActivate} />
    case 'server-pr':
      return (
        <LinkRow
          icon={<GitPullRequest className="size-3.5 text-muted-foreground" />}
          titleLines={wrapTitle ? 2 : 1}
          title={
            <span className="text-muted-foreground">
              {t('bots.items.link.serverPr', 'PR not shown for server work yet')}
            </span>
          }
          disabled
        />
      )
    case 'web':
      return <WebRow row={row} wrapTitle={wrapTitle} onActivate={onActivate} />
    case 'file':
      return (
        <LinkRow
          icon={<FileText className="size-3.5 text-muted-foreground" />}
          titleLines={wrapTitle ? 2 : 1}
          title={wrapTitle ? row.name : <HoverScrollText>{row.name}</HoverScrollText>}
          detail={
            wrapTitle && row.path !== row.name ? (
              <span className="mt-0.5 block truncate text-2xs text-muted-foreground">
                {row.path}
              </span>
            ) : null
          }
          tip={row.path}
          disabled={!fileContext}
          onClick={() => {
            if (fileContext) {
              void openBotItemFile(row.path, fileContext)
              onActivate?.()
            }
          }}
        />
      )
    case 'automation':
      return <AutomationRow bot={bot} row={row} wrapTitle={wrapTitle} />
  }
}

function AutomationRow({
  bot,
  row,
  wrapTitle
}: {
  bot: Bot
  row: Extract<BotItemLinkRow, { kind: 'automation' }>
  wrapTitle?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const { facts } = useItemAutomation(bot, row.ref)
  const note = t('bots.items.link.automationOn', 'Will wake the agent for this item')
  return (
    <LinkRow
      icon={<BotItemStatusGlyph status="waiting" />}
      titleLines={wrapTitle ? 2 : 1}
      title={itemAutomationLabel(row, facts, t)}
      detail={
        wrapTitle ? (
          <span className="mt-0.5 block truncate text-2xs text-muted-foreground">{note}</span>
        ) : null
      }
      tip={note}
    />
  )
}

export function BotItemLinks({
  bot,
  links,
  chat
}: {
  bot: Bot
  links: readonly BotItemLinkView[]
  /** The item's chat, as the worker row's hover card names it. */
  chat: string
}): React.JSX.Element {
  return <BotItemLinkRowList bot={bot} links={links} chat={chat} />
}

/** An item's links as rows, newest page first; each Show more adds the next older page. */
export function BotItemLinkRowList({
  bot,
  links,
  chat,
  initialRows,
  excludeKeys,
  wrapTitle = false,
  onActivate
}: {
  bot: Bot
  links: readonly BotItemLinkView[]
  chat: string
  /** First-page rows in overflow order when rendered inside the "+N" popover. */
  initialRows?: readonly BotItemLinkRow[]
  /** Keys of chips already visible inline, excluded when loading older pages. */
  excludeKeys?: ReadonlySet<string>
  /** Wrap titles up to 2 lines with secondary metadata (used by the "+N" overflow popover). */
  wrapTitle?: boolean
  /** Fired after activating any link row so an enclosing popover can close. */
  onActivate?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const fileContext = useBotItemFileContext(bot)
  const [shown, setShown] = useState(BOT_ITEM_LINK_ROWS)
  const page = useMemo(() => botItemLinkPage(links, shown), [links, shown])
  const rows = useMemo(() => {
    if (!initialRows) {
      return excludeKeys ? page.rows.filter((row) => !excludeKeys.has(row.key)) : page.rows
    }
    if (shown <= BOT_ITEM_LINK_ROWS) {
      return initialRows
    }
    const seen = new Set(initialRows.map((row) => row.key))
    const extra = page.rows.filter(
      (row) => !seen.has(row.key) && (!excludeKeys || !excludeKeys.has(row.key))
    )
    return [...initialRows, ...extra]
  }, [initialRows, excludeKeys, page.rows, shown])
  return (
    <div className="flex flex-col gap-0.5">
      {rows.map((row) => (
        <Row
          key={row.key}
          bot={bot}
          chat={chat}
          row={row}
          fileContext={fileContext}
          wrapTitle={wrapTitle}
          onActivate={onActivate}
        />
      ))}
      {page.more > 0 ? (
        <button
          type="button"
          className="self-start rounded-lg px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          onClick={() => setShown(shown + BOT_ITEM_LINK_ROWS)}
        >
          {t('bots.items.group.showMore', 'Show {{count}} more', { count: page.more })}
        </button>
      ) : null}
    </div>
  )
}
