import {
  Check,
  CircleCheck,
  CircleDot,
  GitMerge,
  GitPullRequest,
  GitPullRequestClosed,
  GitPullRequestDraft,
  X,
  type LucideIcon
} from 'lucide-react'
import { useRef, useState, type MouseEvent, type ReactNode } from 'react'
import type { Translate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import { useNativeChatLinkClick } from '@/components/native-chat/links/actions/native-chat-link-click-context'
import { FadeText } from '@/components/ui/fade-text'
import { isLabelCutOff } from '@/components/ui/text-overflow'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useAppStore } from '@/store'
import type { AppState } from '@/store/types'
import { getTaskPageGitHubPRIconTone } from '@/components/task-page/github/listing/task-page-github-work-item-status'
import type { Bot } from '../../../../../shared/bot-types'
import type { BotItemGitHubRow } from '../../../../../shared/bots/bot-item-link-rows'
import { ActivityRowButton } from '../ActivityRowButton'
import { useBotGroupFileContexts } from '../BotGroupTranscriptOwner'
import type { BotItemFileContext } from './bot-item-file-open'
import { checksLabel } from './bot-item-github-peek-content'

const PR_ICONS: Record<NonNullable<BotItemGitHubRow['state']>, LucideIcon> = {
  open: GitPullRequest,
  draft: GitPullRequestDraft,
  merged: GitMerge,
  closed: GitPullRequestClosed
}

const noFolders: never[] = []

/** One line per link by default, or wrapped up to 2 lines inside the "+N" overflow popover. */
export function LinkRow({
  name,
  tip,
  title = name,
  titleLines = 1,
  ...row
}: Omit<React.ComponentProps<typeof ActivityRowButton>, 'title'> & {
  /** The whole title, which the tooltip adds to `tip` while the row cuts it short. */
  name: string
  /** The title as the row draws it; `name` as plain text without one. */
  title?: ReactNode
  tip?: string
}): React.JSX.Element {
  const titleRef = useRef<HTMLSpanElement | null>(null)
  const [nameCutOff, setNameCutOff] = useState(false)
  const line = (
    <div
      className={cn(
        'flex w-full min-w-0',
        titleLines === 2 ? 'rounded-lg' : 'rounded-sm',
        !row.disabled && 'hover:bg-accent'
      )}
    >
      <ActivityRowButton
        nested={{ settled: false }}
        titleLines={titleLines}
        title={
          <span
            ref={titleRef}
            className={row.disabled ? 'text-muted-foreground' : 'text-(--chat-link)'}
          >
            {title}
          </span>
        }
        {...row}
      />
    </div>
  )
  if (!tip) {
    return line
  }
  // A path already ends in the file's name, and a web address starts with its site.
  const wholeName = tip.includes(name) ? tip : name.includes(tip) ? name : `${name} · ${tip}`
  return (
    <Tooltip
      onOpenChange={(open) => {
        const label = titleRef.current?.parentElement
        if (open && label) {
          setNameCutOff(isLabelCutOff(label))
        }
      }}
    >
      <TooltipTrigger asChild>{line}</TooltipTrigger>
      <TooltipContent side="bottom" align="start" className="[overflow-wrap:anywhere]">
        {nameCutOff ? wholeName : tip}
      </TooltipContent>
    </Tooltip>
  )
}

/** A title, then a muted label beside it that stays whole. */
export function TitleWithLabel({
  title,
  label,
  muted
}: {
  title: ReactNode
  label: ReactNode
  muted?: boolean
}): React.JSX.Element {
  return (
    <span className="flex min-w-0 items-baseline gap-1.5">
      <FadeText className={cn(muted && 'text-muted-foreground')}>{title}</FadeText>
      {label ? (
        <span className="shrink-0 text-2xs tabular-nums text-muted-foreground">{label}</span>
      ) : null}
    </span>
  )
}

// Each cache the store holds, its titles by upper-cased identifier: built once per cache, shared by
// every Linear row, so a store write elsewhere costs a row one lookup, not a scan of the cache.
const linearTitlesByCache = new WeakMap<AppState['linearIssueCache'], ReadonlyMap<string, string>>()

function linearTitles(cache: AppState['linearIssueCache']): ReadonlyMap<string, string> {
  let titles = linearTitlesByCache.get(cache)
  if (!titles) {
    const byIdentifier = new Map<string, string>()
    for (const entry of Object.values(cache)) {
      const identifier = entry?.data?.identifier.toUpperCase()
      if (identifier && entry?.data && !byIdentifier.has(identifier)) {
        byIdentifier.set(identifier, entry.data.title)
      }
    }
    titles = byIdentifier
    linearTitlesByCache.set(cache, titles)
  }
  return titles
}

/** A Linear issue's title, when Knotport's Linear cache has read it; never a fetch of its own. */
export function useLinearTitle(identifier: string | null): string | null {
  return useAppStore((state) =>
    identifier ? (linearTitles(state.linearIssueCache).get(identifier) ?? null) : null
  )
}

/** The item view's link handler: the workspace card's popover and destinations, from the bot's folder. A
 *  click it leaves alone (a plain click when the setting opens nothing) goes to the system browser, as the
 *  workspace card's link falls through to its anchor. */
export function useOpenWeb(): (url: string, event: MouseEvent<HTMLElement>) => void {
  const onLinkClick = useNativeChatLinkClick()
  return (url, event) => {
    if (!onLinkClick) {
      openAppHttpLink(url, { event })
      return
    }
    onLinkClick(event, url)
    if (!event.defaultPrevented) {
      openAppHttpLink(url, { event, destination: 'system' })
    }
  }
}

/** Shape and color both say the state, as the task page draws PRs; an issue reads green open, purple done. */
export function gitHubIcon(row: BotItemGitHubRow): React.JSX.Element {
  if (!row.state) {
    const Icon = row.type === 'pr' ? GitPullRequest : CircleDot
    return <Icon className="size-3.5 text-muted-foreground" />
  }
  if (row.type === 'issue') {
    const done = row.state === 'closed'
    const Icon = done ? CircleCheck : CircleDot
    return (
      <Icon
        className={cn(
          'size-3.5',
          getTaskPageGitHubPRIconTone({
            type: 'pr',
            state: done ? 'merged' : 'open'
          })
        )}
      />
    )
  }
  const Icon = PR_ICONS[row.state]
  return (
    <Icon
      className={cn('size-3.5', getTaskPageGitHubPRIconTone({ type: 'pr', state: row.state }))}
    />
  )
}

/** CI only where it can still change: open and draft PRs, and only once it has an outcome. */
export function ciGlyph(t: Translate, row: BotItemGitHubRow): React.JSX.Element | null {
  if (
    row.type !== 'pr' ||
    (row.state !== 'open' && row.state !== 'draft') ||
    (row.checks !== 'success' && row.checks !== 'failure')
  ) {
    return null
  }
  const ok = row.checks === 'success'
  const Icon = ok ? Check : X
  return (
    <Icon
      role="img"
      aria-label={checksLabel(t, row.checks) ?? undefined}
      strokeWidth={2.5}
      className={cn('size-3', ok ? 'text-status-success' : 'text-destructive')}
    />
  )
}

/** Files open only inside the bot's own folder. */
export function useBotItemFileContext(bot: Bot): BotItemFileContext | undefined {
  return useBotGroupFileContexts(noFolders, bot, '').get(bot.id)
}
