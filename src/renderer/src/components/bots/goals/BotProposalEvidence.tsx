// What a proposal rests on, folded under it: each linked signal with where it came from.
import { useId, useState } from 'react'
import { ChevronRight, GitCommitHorizontal, ListChecks, Users } from 'lucide-react'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { formatUiShortTimeAgo } from '@/i18n/short-time-ago'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import { cn } from '@/lib/class-names'
import { GitHubIcon } from '@/components/icons/GitHubIcon'
import { LinearIcon } from '@/components/icons/LinearIcon'
import { SlackIcon } from '@/components/icons/SlackIcon'
import type { Bot } from '../../../../../shared/bot-types'
import type { GoalFinding, GoalFindingSource } from '../../../../../shared/bots/bot-goals'
import { folderWorkspaceKey } from '../../../../../shared/workspace/identity/workspace-scope'
import { useBotFindings } from './use-bot-goals'

const SOURCE_ICONS: Record<GoalFindingSource, React.ComponentType<{ className?: string }>> = {
  github: GitHubIcon,
  slack: SlackIcon,
  linear: LinearIcon,
  group: Users,
  git: GitCommitHorizontal,
  items: ListChecks
}

/** One signal, read-only: its source, what it says, when, and its link when it has one. */
export function BotFindingRow({
  bot,
  finding,
  now
}: {
  bot: Bot
  finding: GoalFinding
  now: number
}): React.JSX.Element {
  const locale = useIntlLocale()
  const t = useTranslate()
  const Icon = SOURCE_ICONS[finding.source]
  const { url } = finding
  const body = (
    <>
      <span className="flex h-[1lh] w-4 shrink-0 items-center justify-center text-muted-foreground">
        <Icon className="size-3" />
      </span>
      <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
        {finding.summary}
        {finding.state === 'archived' ? (
          <span className="text-muted-foreground"> · {t('bots.goals.archived', 'archived')}</span>
        ) : null}
      </span>
      <span className="shrink-0 text-muted-foreground tabular-nums">
        {formatUiShortTimeAgo(finding.occurredAt, locale, now)}
      </span>
    </>
  )
  const className = 'flex w-full min-w-0 items-start gap-1.5 rounded-sm px-[4px] py-1 text-left'
  return (
    <li className="text-xs leading-[max(18px,1.5em)]">
      {url ? (
        <button
          type="button"
          className={cn(
            className,
            'hover:bg-foreground/5 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring'
          )}
          onClick={(event) =>
            openAppHttpLink(url, { worktreeId: folderWorkspaceKey(bot.folderWorkspaceId), event })
          }
        >
          {body}
        </button>
      ) : (
        <div className={className}>{body}</div>
      )}
    </li>
  )
}

export function BotProposalEvidence({
  bot,
  proposalId,
  count,
  now
}: {
  bot: Bot
  proposalId: string
  count: number
  now: number
}): React.JSX.Element | null {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const listId = useId()
  const { findings, failed } = useBotFindings(bot, { proposalId }, open)
  // A look's own suggestion cites its link in the reason, and no signals.
  if (count === 0) {
    return null
  }
  return (
    <div>
      {/* It and the rows below reach out 4px at any text size: with a 1px ring, all a group chat has. */}
      <button
        type="button"
        aria-expanded={open}
        aria-controls={listId}
        className="-ml-[4px] flex items-center gap-0.5 rounded-sm px-[4px] py-px text-xs leading-[max(18px,1.5em)] text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        onClick={() => setOpen(!open)}
      >
        {t('bots.goals.evidence', 'Why? · {{count}} linked signals', {
          count,
          defaultValue_one: 'Why? · {{count}} linked signal'
        })}
        <ChevronRight
          className={cn('size-3 transition-transform', open && 'rotate-90')}
          aria-hidden
        />
      </button>
      <ul id={listId} hidden={!open} className="-mx-[4px] mt-0.5">
        {open && failed ? (
          <li className="px-[4px] text-xs text-muted-foreground">
            {t('bots.goals.evidenceFailed', 'Could not read these signals.')}
          </li>
        ) : null}
        {open
          ? findings?.map((finding) => (
              <BotFindingRow key={finding.id} bot={bot} finding={finding} now={now} />
            ))
          : null}
      </ul>
    </div>
  )
}
