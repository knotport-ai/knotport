// What a proposal rests on, folded under it: each linked signal with where it came from, and each other
// address the same thing was seen under, such as every run one test failed in.
import { useId, useState } from 'react'
import { ChevronRight, GitCommitHorizontal, Link, ListChecks, Users } from 'lucide-react'
import { EmptyState } from '@/components/ui/EmptyState'
import { Skeleton } from '@/components/ui/skeleton'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { formatUiShortTimeAgo } from '@/i18n/short-time-ago'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import { cn } from '@/lib/class-names'
import { GitHubIcon } from '@/components/icons/GitHubIcon'
import { LinearIcon } from '@/components/icons/LinearIcon'
import { SlackIcon } from '@/components/icons/SlackIcon'
import type { Bot } from '../../../../../shared/bot-types'
import type { GoalFinding, GoalFindingSource } from '../../../../../shared/bots/bot-goals'
import type { GoalProposalView } from '../../../../../shared/bots/bot-goal-views'
import { folderWorkspaceKey } from '../../../../../shared/workspace/identity/workspace-scope'
import { proposalLinkLabel } from './bot-goal-copy'
import { useBotFindings } from './use-bot-goals'

const SOURCE_ICONS: Record<GoalFindingSource, React.ComponentType<{ className?: string }>> = {
  github: GitHubIcon,
  slack: SlackIcon,
  linear: LinearIcon,
  group: Users,
  git: GitCommitHorizontal,
  items: ListChecks
}

const ROW_CLASS = 'flex w-full min-w-0 items-start gap-1.5 rounded-sm px-[4px] py-1 text-left'

function EvidenceRow({
  bot,
  Icon,
  url,
  children
}: {
  bot: Bot
  Icon: React.ComponentType<{ className?: string }>
  /** Where it opens; one without only reads. */
  url: string | null
  children: React.ReactNode
}): React.JSX.Element {
  const body = (
    <>
      <span className="flex h-[1lh] w-4 shrink-0 items-center justify-center text-muted-foreground">
        <Icon className="size-3" />
      </span>
      {children}
    </>
  )
  return (
    <li className="text-xs leading-[max(18px,1.5em)]">
      {url ? (
        <button
          type="button"
          className={cn(
            ROW_CLASS,
            'hover:bg-foreground/5 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring'
          )}
          onClick={(event) =>
            openAppHttpLink(url, { worktreeId: folderWorkspaceKey(bot.folderWorkspaceId), event })
          }
        >
          {body}
        </button>
      ) : (
        <div className={ROW_CLASS}>{body}</div>
      )}
    </li>
  )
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
  return (
    <EvidenceRow bot={bot} Icon={SOURCE_ICONS[finding.source]} url={finding.url}>
      <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
        {finding.summary}
        {finding.state === 'archived' ? (
          <span className="text-muted-foreground"> · {t('bots.goals.archived', 'archived')}</span>
        ) : null}
      </span>
      <span className="shrink-0 text-muted-foreground tabular-nums">
        {formatUiShortTimeAgo(finding.occurredAt, locale, now)}
      </span>
    </EvidenceRow>
  )
}

export function BotProposalEvidence({
  bot,
  proposal: { id: proposalId, evidenceCount, why, links },
  now
}: {
  bot: Bot
  proposal: Pick<GoalProposalView, 'id' | 'evidenceCount' | 'why' | 'links'>
  now: number
}): React.JSX.Element | null {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const listId = useId()
  const reads = open && evidenceCount > 0
  const { findings, failed, retry } = useBotFindings(bot, { proposalId }, reads)
  const loading = reads && findings === null && !failed
  // A look's own suggestion cites its link in the reason, and no signals.
  const linked = (links ?? []).filter((link) => !why.includes(link))
  // A signal's own link is among them, so the two are never added up.
  const count = Math.max(evidenceCount, evidenceCount > 0 ? (links?.length ?? 0) : linked.length)
  if (count === 0) {
    return null
  }
  const shown = new Set(findings?.map(({ url }) => url))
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
        {loading ? (
          <li
            className="flex flex-col gap-1.5 px-[4px] py-1"
            role="status"
            aria-busy="true"
            aria-label={t('emptyState.goals.loadingSignals', 'Loading signals')}
          >
            <Skeleton className="h-3 w-3/4" />
            <Skeleton className="h-3 w-1/2" />
          </li>
        ) : open && failed ? (
          // On the signals' edges, with the list's 4px as its only side padding, and as tall as the
          // loading rows it replaces.
          <li className="px-[4px] py-0.25">
            <EmptyState
              size="row"
              kind="failed"
              flush
              title={t('emptyState.goals.loadSignalsFailed', 'Couldn’t load signals')}
              primaryAction={{
                label: t('emptyState.retry', 'Try again'),
                retry: true,
                onClick: retry
              }}
            />
          </li>
        ) : open ? (
          findings?.map((finding) => (
            <BotFindingRow key={finding.id} bot={bot} finding={finding} now={now} />
          ))
        ) : null}
        {open && (findings || failed || evidenceCount === 0)
          ? linked
              .filter((link) => !shown.has(link))
              .map((link) => (
                <EvidenceRow
                  key={link}
                  bot={bot}
                  Icon={/^https:\/\/(?:www\.)?github\.com\//i.test(link) ? GitHubIcon : Link}
                  url={link}
                >
                  <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                    {proposalLinkLabel(link, t)}
                  </span>
                </EvidenceRow>
              ))
          : null}
      </ul>
    </div>
  )
}
