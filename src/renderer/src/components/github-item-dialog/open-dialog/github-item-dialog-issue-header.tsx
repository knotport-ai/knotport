import React from 'react'
import {
  ArrowRight,
  Check,
  ChevronDown,
  ChevronLeft,
  CircleDashed,
  CircleDot,
  Copy,
  ExternalLink,
  FolderKanban,
  Plus,
  RefreshCw
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { ButtonGroup } from '@/components/ui/button-group'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { StatusBadge } from '@/components/ui/status-badge'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { getWorkItemStateTone } from '@/components/github/work-item-state-badge'
import { cn } from '@/lib/class-names'
import { parseGitHubItemRepository as parseOwnerRepoFromItemUrl } from '../../../../../shared/github/work-items/work-item-target'
import { formatRelativeTime } from '@/components/github/work-item-state-presentation'
import { Trans } from 'react-i18next'
import { i18n } from '@/i18n/i18n'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import type { GitHubWorkItem } from '../../../../../shared/github/work-items/work-item-types'
import { WorkItemIssueSourceIndicator } from './work-item-issue-source-indicator'
import { GitHubItemDialogWorkspaceEntry } from './github-item-dialog-workspace-entry'
import { WorkItemStateBadge } from '../load-item-details/work-item-state-badge'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'

export function GitHubItemDialogIssueHeader({
  workItem,
  refreshTask,
  refreshing,
  canRefreshTask,
  refreshUnsupported,
  backLabel,
  onClose,
  linkCopied,
  setLinkCopyButtonRef,
  handleCopyWorkItemLink,
  issueAttachedWorkspace,
  handleOpenOrUseIssueWorkspace,
  onUse,
  localState,
  effectiveRepoId,
  repoPath,
  issueAttachedWorkspaceLabel,
  statusEditable,
  hostShowsWorkspace
}: {
  refreshTask?: () => Promise<void>
  refreshing: boolean
  canRefreshTask: boolean
  refreshUnsupported: boolean
  workItem: GitHubWorkItem
  backLabel: string | null
  onClose: () => void
  linkCopied: boolean
  setLinkCopyButtonRef: (node: HTMLButtonElement | null) => void
  handleCopyWorkItemLink: () => Promise<void>
  issueAttachedWorkspace: object | null
  handleOpenOrUseIssueWorkspace: (item: GitHubWorkItem) => void
  onUse: (item: GitHubWorkItem) => void
  localState: GitHubWorkItem['state']
  effectiveRepoId: string | null
  repoPath: string | null
  issueAttachedWorkspaceLabel: string | null
  /** The edit section's Status control shows this issue's state, so a narrow header leaves it out. */
  statusEditable: boolean
  /** The surrounding page already shows and opens the attached workspace (the Tasks board's panel). */
  hostShowsWorkspace: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const ownerRepo = parseOwnerRepoFromItemUrl(workItem.url)

  return (
    <>
      <div className="flex-none px-6 pt-2.5">
        <div className="flex items-center gap-2 text-[13px] text-muted-foreground">
          {backLabel !== null && (
            <>
              <Button
                type="button"
                variant="ghost-muted"
                size="sm"
                onClick={onClose}
                className="-ms-2 h-7"
                aria-label={backLabel}
              >
                <ChevronLeft className="size-4" />
                {backLabel}
              </Button>
              <span className="text-border">·</span>
            </>
          )}
          {ownerRepo ? (
            <>
              <span className="truncate">
                <span className="text-muted-foreground">{ownerRepo.owner}</span>
                <span className="mx-1 text-muted-foreground/60">/</span>
                <span className="font-medium text-foreground">{ownerRepo.repo}</span>
              </span>
              <span className="text-muted-foreground/60">·</span>
            </>
          ) : null}
          <span className="font-mono text-muted-foreground">#{workItem.number}</span>
          <div className="ms-auto flex items-center gap-1">
            {refreshTask ? (
              <Tooltip>
                <TooltipTrigger asChild>
                  {/* A disabled button gets no pointer events; the span keeps its reason reachable. */}
                  <span className="inline-flex">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      disabled={!canRefreshTask || refreshing}
                      onClick={() => void refreshTask()}
                      aria-label={t('auto.components.GitHubItemDialog.refreshTask', 'Refresh task')}
                    >
                      <RefreshCw className={cn('size-4', refreshing && 'animate-spin')} />
                    </Button>
                  </span>
                </TooltipTrigger>
                <TooltipContent side="bottom" sideOffset={6}>
                  {refreshUnsupported
                    ? t(
                        'auto.components.GitHubItemDialog.refreshTaskUnsupported',
                        'Update Knotport on this server to refresh tasks here.'
                      )
                    : t('auto.components.GitHubItemDialog.refreshTask', 'Refresh task')}
                </TooltipContent>
              </Tooltip>
            ) : null}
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

      {/* A narrow pane (the board's detail panel) gets the S1 panel title, the state once (the Status
          control below, or a small badge without one) and one quiet workspace entry beside the metadata.
          The tool row above and this title block read as one band with a single hairline below. */}
      <div className="@container/issue-head flex-none border-b border-border/60 px-6 pt-2 pb-4">
        <div className="flex flex-col items-start gap-2.5 @3xl/issue-head:flex-row @3xl/issue-head:gap-4">
          <h1 className="min-w-0 self-stretch break-words text-settings-heading font-semibold text-foreground @3xl/issue-head:flex-1 @3xl/issue-head:self-auto @3xl/issue-head:text-[28px] @3xl/issue-head:font-medium @3xl/issue-head:leading-tight">
            <span>{workItem.title}</span>
            <span className="ms-1 font-normal text-muted-foreground @3xl/issue-head:ms-2 @3xl/issue-head:font-light">
              #{workItem.number}
            </span>
          </h1>
          <div className="hidden shrink-0 items-center gap-2 @3xl/issue-head:flex">
            {/* Keep Knotport’s primary workspace action prominent. */}
            {issueAttachedWorkspace ? (
              <DropdownMenu modal={false}>
                <ButtonGroup>
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => handleOpenOrUseIssueWorkspace(workItem)}
                    className="gap-1.5 whitespace-nowrap"
                    aria-label={t(
                      'auto.components.GitHubItemDialog.84855fedd0',
                      'Open workspace attached to issue'
                    )}
                  >
                    {t('auto.components.GitHubItemDialog.726db41722', 'Open workspace')}
                    <ArrowRight className="size-3.5" />
                  </Button>
                  <DropdownMenuTrigger asChild>
                    <Button
                      type="button"
                      size="icon-sm"
                      aria-label={t(
                        'auto.components.GitHubItemDialog.fe6ff12dc2',
                        'More issue workspace actions'
                      )}
                    >
                      <ChevronDown className="size-3.5" />
                    </Button>
                  </DropdownMenuTrigger>
                </ButtonGroup>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={() => onUse(workItem)}>
                    <Plus className="size-4" />
                    {t('auto.components.GitHubItemDialog.36182aa57f', 'Start new workspace')}
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => openAppHttpLink(workItem.url)}>
                    <ExternalLink className="size-4" />
                    {t('auto.components.GitHubItemDialog.3fdf777817', 'Open on GitHub')}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            ) : (
              <Button
                type="button"
                size="sm"
                onClick={() => onUse(workItem)}
                className="gap-1.5 whitespace-nowrap"
                aria-label={t('auto.components.GitHubItemDialog.0ab4664a8b', 'Start workspace')}
              >
                {t('auto.components.GitHubItemDialog.0ab4664a8b', 'Start workspace')}
                <ArrowRight className="size-3.5" />
              </Button>
            )}
          </div>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2 text-[13px] text-muted-foreground">
          <StatusBadge
            variant="wash"
            tone={getWorkItemStateTone({ type: 'issue', state: localState }, 'neutral')}
            icon={
              localState === 'closed' ? (
                <CircleDashed className="size-3" />
              ) : (
                <CircleDot className="size-3" />
              )
            }
            className="hidden @3xl/issue-head:inline-flex"
          >
            {localState === 'closed'
              ? t('auto.components.GitHubItemDialog.ab050dffec', 'Closed')
              : t('auto.components.GitHubItemDialog.dc1ca081a8', 'Open')}
          </StatusBadge>
          {statusEditable ? null : (
            <WorkItemStateBadge
              item={{ ...workItem, state: localState }}
              className="@3xl/issue-head:hidden"
            />
          )}
          <span className="flex flex-wrap items-center gap-1.5">
            <span>
              <Trans
                i18n={i18n}
                defaults={t(
                  'auto.components.GitHubItemDialog.authorOpenedThisIssue',
                  '<author/> opened this issue'
                )}
                components={{
                  author: (
                    <span className="font-semibold text-foreground">
                      {workItem.author ??
                        t('auto.components.GitHubItemDialog.773ff70035', 'unknown')}
                    </span>
                  )
                }}
              />
            </span>
            <span className="text-muted-foreground/80">
              {t(
                'auto.components.GitHubItemDialog.middotUpdatedRelativeTime',
                '· updated {{time}}',
                {
                  time: formatRelativeTime(workItem.updatedAt, intlLocale)
                }
              )}
            </span>
          </span>
          <WorkItemIssueSourceIndicator
            url={workItem.url}
            repoId={effectiveRepoId}
            repoPath={repoPath}
          />
          {issueAttachedWorkspaceLabel ? (
            <span className="hidden min-w-0 items-center gap-1.5 @3xl/issue-head:inline-flex">
              <FolderKanban className="size-3.5 shrink-0" />
              <span className="truncate">{issueAttachedWorkspaceLabel}</span>
            </span>
          ) : null}
          <GitHubItemDialogWorkspaceEntry
            workItem={workItem}
            attachedLabel={issueAttachedWorkspace ? issueAttachedWorkspaceLabel : null}
            hostShowsWorkspace={hostShowsWorkspace}
            onOpen={handleOpenOrUseIssueWorkspace}
            onUse={onUse}
            className="@3xl/issue-head:hidden"
          />
        </div>
      </div>
    </>
  )
}
