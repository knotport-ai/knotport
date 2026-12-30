import React from 'react'
import {
  ArrowRight,
  Check,
  ChevronLeft,
  CircleDot,
  Copy,
  ExternalLink,
  FolderKanban,
  GitPullRequest,
  Plus
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { SmartTruncate } from '@/components/ui/smart-truncate'
import { formatRelativeTime } from '@/components/github/work-item-state-presentation'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import type { GitHubWorkItem } from '../../../../../shared/github/work-items/work-item-types'
import { WorkItemIssueSourceIndicator } from './work-item-issue-source-indicator'
import { WorkItemStateBadge } from '../load-item-details/work-item-state-badge'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'

export function GitHubItemDialogPRHeader({
  workItem,
  backLabel,
  onClose,
  localState,
  issueAttachedWorkspaceLabel,
  effectiveRepoId,
  repoPath,
  onUse,
  linkCopied,
  setLinkCopyButtonRef,
  handleCopyWorkItemLink,
  embedded = false
}: {
  workItem: GitHubWorkItem
  backLabel: string | null
  onClose: () => void
  localState: GitHubWorkItem['state']
  issueAttachedWorkspaceLabel: string | null
  effectiveRepoId: string | null
  repoPath: string | null
  onUse: (item: GitHubWorkItem) => void
  linkCopied: boolean
  setLinkCopyButtonRef: (node: HTMLButtonElement | null) => void
  handleCopyWorkItemLink: () => Promise<void>
  /** Flush in a host pane: its hairline is the only edge, so the header drops its shadow. */
  embedded?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const Icon = workItem.type === 'pr' ? GitPullRequest : CircleDot

  return (
    // A narrow pane (the board's detail panel) keeps Back and the actions on top and gives the title its own row.
    <div
      className={cn(
        '@container/pr-head flex-none border-b border-border/60 bg-card/80 px-4 py-3 backdrop-blur supports-[backdrop-filter]:bg-card/70',
        !embedded && 'shadow-xs'
      )}
    >
      <div className="flex flex-wrap items-start gap-x-3 gap-y-2 @3xl/pr-head:flex-nowrap">
        {backLabel !== null && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onClose}
            className="-ms-1 mt-0.5 shrink-0"
            aria-label={backLabel}
          >
            <ChevronLeft className="size-4" />
            {backLabel}
          </Button>
        )}
        <div className="mt-0.5 hidden size-8 shrink-0 items-center justify-center rounded-md bg-muted/40 text-muted-foreground @3xl/pr-head:flex">
          <Icon className="size-4" />
        </div>
        <div className="order-last w-full min-w-0 space-y-1 @3xl/pr-head:order-none @3xl/pr-head:w-auto @3xl/pr-head:flex-1">
          <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
            <WorkItemStateBadge item={{ ...workItem, state: localState }} />
            <span className="font-mono">#{workItem.number}</span>
            <span>
              {workItem.type === 'pr'
                ? t('auto.components.GitHubItemDialog.a2495e4784', 'Pull request')
                : t('auto.components.GitHubItemDialog.3e544d966d', 'Issue')}
            </span>
          </div>
          <h2 className="text-sm font-semibold leading-snug text-foreground">{workItem.title}</h2>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted-foreground">
            <span>
              {workItem.author ?? t('auto.components.GitHubItemDialog.773ff70035', 'unknown')}
            </span>
            <span>
              {t('auto.components.GitHubItemDialog.updatedRelativeTime', 'updated {{time}}', {
                time: formatRelativeTime(workItem.updatedAt, intlLocale)
              })}
            </span>
            {workItem.branchName && (
              <span className="max-w-full rounded-md bg-muted/40 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                <SmartTruncate mode="path" text={workItem.branchName} />
              </span>
            )}
            {issueAttachedWorkspaceLabel ? (
              <span className="inline-flex min-w-0 items-center gap-1">
                <FolderKanban className="size-3 shrink-0" />
                <span className="truncate">{issueAttachedWorkspaceLabel}</span>
              </span>
            ) : null}
          </div>
          {workItem.type === 'issue' && (
            <WorkItemIssueSourceIndicator
              url={workItem.url}
              repoId={effectiveRepoId}
              repoPath={repoPath}
            />
          )}
        </div>
        <div className="ms-auto flex shrink-0 items-center justify-end gap-1">
          {workItem.type === 'pr' && (
            <>
              <Button
                type="button"
                size="sm"
                onClick={() => onUse(workItem)}
                className="hidden whitespace-nowrap @3xl/pr-head:inline-flex"
                aria-label={t('auto.components.GitHubItemDialog.0caac1a18f', 'Start workspace')}
              >
                {t('auto.components.GitHubItemDialog.0caac1a18f', 'Start workspace')}
                <ArrowRight className="size-3.5" />
              </Button>
              {/* A narrow pane keeps the action quiet beside the icons, as the issue header does. */}
              <Button
                type="button"
                variant="ghost-muted"
                size="xs"
                onClick={() => onUse(workItem)}
                className="@3xl/pr-head:hidden"
              >
                <Plus className="size-3.5" />
                {t('auto.components.GitHubItemDialog.0caac1a18f', 'Start workspace')}
              </Button>
            </>
          )}
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                ref={setLinkCopyButtonRef}
                type="button"
                variant="ghost"
                size="icon-sm"
                onClick={() => void handleCopyWorkItemLink()}
                aria-label={t('auto.components.GitHubItemDialog.c43fe79ee0', 'Copy GitHub link')}
              >
                {linkCopied ? (
                  <Check className="size-4 text-emerald-500" />
                ) : (
                  <Copy className="size-4" />
                )}
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom" sideOffset={6}>
              {linkCopied
                ? t('auto.components.GitHubItemDialog.038b3d39b1', 'Copied')
                : t('auto.components.GitHubItemDialog.c43fe79ee0', 'Copy GitHub link')}
            </TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={(event) => openAppHttpLink(workItem.url, { event })}
                aria-label={t('auto.components.GitHubItemDialog.3fdf777817', 'Open on GitHub')}
              >
                <ExternalLink className="size-4" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom" sideOffset={6}>
              {t('auto.components.GitHubItemDialog.3fdf777817', 'Open on GitHub')}
            </TooltipContent>
          </Tooltip>
        </div>
      </div>
    </div>
  )
}
