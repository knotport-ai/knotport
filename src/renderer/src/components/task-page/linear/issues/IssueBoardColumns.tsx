import type { TaskPageComposerActionsModel } from '../../use-task-page-composer-actions'
import { cn } from '@/lib/class-names'
import { findLinearIssueWorkspaceAttachmentInIndex } from '@/lib/work-items/linear/linear-issue-workspace-attachment'
import { getWorktreeAttachmentLabel } from '@/lib/workspace/display/worktree-attachment-label'
import { LinearPriorityIcon } from '@/components/task-page/linear/issues/linear-priority-icon'
import { Tooltip, TooltipTrigger, TooltipContent } from '@/components/ui/tooltip'
import { AvatarStack } from '@/components/ui/avatar-stack'
import { BadgeOverflow } from '@/components/ui/badge'
import { StatusBadge } from '@/components/ui/status-badge'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { FolderOpen, ArrowRight, ExternalLink } from 'lucide-react'
import { LinearStateCell } from './task-page-linear-state-cell'
import { formatRelativeTime } from '../../task-page-source-context'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import type { LinearIssue } from '../../../../../../shared/linear/issue-types'

// The assignee closes the card's foot as a face; its name stays on hover and for screen readers.
function LinearBoardAssignee({
  assignee
}: {
  assignee: LinearIssue['assignee']
}): React.JSX.Element {
  const t = useTranslate()
  if (!assignee) {
    return <span>{t('auto.components.TaskPage.42a9160321', 'Unassigned')}</span>
  }
  return (
    <AvatarStack
      names={[assignee.displayName]}
      avatars={[
        assignee.avatarUrl ? (
          <img
            key="assignee"
            src={assignee.avatarUrl}
            alt=""
            title={assignee.displayName}
            className="size-4 shrink-0 rounded-full"
          />
        ) : (
          <span
            key="assignee"
            title={assignee.displayName}
            className="flex size-4 shrink-0 items-center justify-center rounded-full bg-status-wash text-3xs text-badge-neutral"
          >
            {assignee.displayName.charAt(0).toUpperCase()}
          </span>
        )
      ]}
    />
  )
}
export function TaskPageLinearIssueBoardColumns({
  model
}: {
  model: TaskPageComposerActionsModel
}): React.JSX.Element | null {
  const t = useTranslate()
  const {
    selectedLinearWorkspaceId,
    linearTaskSourceContext,
    selectedLinearIssueId,
    setSelectedLinearIssue,
    linearBoardDraggingIssueId,
    setLinearBoardDraggingIssueId,
    linearBoardDragOverKey,
    setLinearBoardDragOverKey,
    linearBoardUpdatingIssueIds,
    linearIssueAttachmentIndex,
    effectiveLinearDisplayProperties,
    linearBoardSections,
    linearStatusBoardEnabled,
    handleLinearBoardCardDragStart,
    handleLinearBoardDragOver,
    handleLinearBoardDrop,
    handleOpenOrUseLinearItem
  } = model
  return (
    <div className="grid min-w-0 gap-3 p-3 md:grid-cols-2 xl:grid-cols-3">
      {linearBoardSections.map((section) => (
        <section
          key={section.key}
          onDragOver={(event) => handleLinearBoardDragOver(section, event)}
          onDrop={(event) => void handleLinearBoardDrop(section, event)}
          className={cn(
            // The Tasks board's column: one tint, a header row on space, no strip.
            'min-h-0 rounded-[10px] bg-settings-surface-subtle transition-[background-color]',
            linearBoardDragOverKey === section.key && 'bg-foreground/[0.07]'
          )}
        >
          <div className="flex h-9 items-center justify-between px-3">
            <span className="truncate text-xs font-medium text-foreground">{section.label}</span>
            <span className="text-[11px] text-muted-foreground tabular-nums">
              {section.issues.length}
            </span>
          </div>
          <div className="space-y-1.5 px-1.5 pb-2">
            {section.issues.map((issue) => {
              const selected = issue.id === selectedLinearIssueId
              const labels = issue.labels.slice(0, 2)
              const dragging = linearBoardDraggingIssueId === issue.id
              const updating = linearBoardUpdatingIssueIds.has(issue.id)
              const teamLabel =
                selectedLinearWorkspaceId === 'all' && issue.workspaceName
                  ? `${issue.workspaceName} / ${issue.team.name}`
                  : issue.team.name
              const attachedWorkspace = findLinearIssueWorkspaceAttachmentInIndex(
                linearIssueAttachmentIndex,
                issue
              )
              const attachedWorkspaceLabel = attachedWorkspace
                ? getWorktreeAttachmentLabel(attachedWorkspace)
                : null
              return (
                <div
                  key={issue.id}
                  data-task-detail-trigger=""
                  role="button"
                  tabIndex={0}
                  draggable={linearStatusBoardEnabled && !updating}
                  aria-current={selected ? 'true' : undefined}
                  data-current={selected ? 'true' : undefined}
                  aria-disabled={updating ? 'true' : undefined}
                  onDragStart={(event) => handleLinearBoardCardDragStart(issue, event)}
                  onDragEnd={() => {
                    setLinearBoardDraggingIssueId(null)
                    setLinearBoardDragOverKey(null)
                  }}
                  onClick={() => setSelectedLinearIssue(issue)}
                  onKeyDown={(e) => {
                    if (e.target !== e.currentTarget) {
                      return
                    }
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      setSelectedLinearIssue(issue)
                    }
                  }}
                  className={cn(
                    // Borderless card on the column's tint; hover and selection only change the fill.
                    'group/row flex cursor-pointer flex-col gap-1.5 rounded-[10px] bg-surface-raised px-2.5 pt-2 pb-2.5 text-start shadow-surface-raised outline-none transition-[background-color,opacity] hover:bg-list-row-hover focus-visible:ring-2 focus-visible:ring-ring/50',
                    linearStatusBoardEnabled && !updating && 'cursor-grab active:cursor-grabbing',
                    selected && 'bg-list-row-selected hover:bg-list-row-selected',
                    dragging && 'opacity-50',
                    updating && 'cursor-wait opacity-70'
                  )}
                >
                  {/* Head row as on the Tasks board: the identifier top left, the tools top right. */}
                  <div className="-my-0.5 flex min-w-0 items-center gap-1.5">
                    {effectiveLinearDisplayProperties.has('priority') ? (
                      <LinearPriorityIcon priority={issue.priority} className="size-3.5" />
                    ) : null}
                    <span className="min-w-0 truncate font-mono text-2xs text-muted-foreground">
                      {issue.identifier}
                    </span>
                    <span className="flex-1" />
                    <div className="flex shrink-0 items-center gap-1">
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button
                            // Why: solid primary when a workspace is already linked so Open reads stronger than Start.
                            variant={attachedWorkspace ? 'default' : 'ghost'}
                            size="icon-xs"
                            data-contextual-tour-target="tasks-start-workspace"
                            onClick={(event) => {
                              event.stopPropagation()
                              handleOpenOrUseLinearItem(issue)
                            }}
                            aria-label={
                              attachedWorkspace
                                ? t(
                                    'auto.components.TaskPage.linearOpenAttachedWorkspace',
                                    'Open workspace attached to {{value0}}',
                                    {
                                      value0: issue.identifier
                                    }
                                  )
                                : t(
                                    'auto.components.TaskPage.ff90d0abc7',
                                    'Start workspace from {{value0}}',
                                    {
                                      value0: issue.identifier
                                    }
                                  )
                            }
                          >
                            {attachedWorkspace ? (
                              <FolderOpen className="size-3.5" />
                            ) : (
                              <ArrowRight className="size-3.5" />
                            )}
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent side="bottom" sideOffset={6}>
                          {attachedWorkspace
                            ? t('auto.components.TaskPage.606a85c774', 'Open')
                            : t('auto.components.TaskPage.7d08e8be0f', 'Start')}
                        </TooltipContent>
                      </Tooltip>
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        onClick={(event) => {
                          event.stopPropagation()
                          openAppHttpLink(issue.url, { event })
                        }}
                        aria-label={t(
                          'auto.components.TaskPage.246bd64aed',
                          'Open {{value0}} in Linear',
                          {
                            value0: issue.identifier
                          }
                        )}
                      >
                        <ExternalLink className="size-3.5" />
                      </Button>
                    </div>
                  </div>
                  <h3 className="line-clamp-2 text-[13px] font-medium leading-snug text-foreground">
                    {issue.title}
                  </h3>
                  <div className="flex min-w-0 items-center gap-2 text-[11px] text-muted-foreground">
                    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                      {effectiveLinearDisplayProperties.has('state') ? (
                        <LinearStateCell
                          issue={issue}
                          className="px-1.5 py-0.5"
                          sourceContext={linearTaskSourceContext}
                        />
                      ) : null}
                      {effectiveLinearDisplayProperties.has('team') ? (
                        <span className="truncate">{teamLabel}</span>
                      ) : null}
                      {effectiveLinearDisplayProperties.has('updated') ? (
                        <span>{formatRelativeTime(issue.updatedAt)}</span>
                      ) : null}
                      {attachedWorkspaceLabel ? (
                        <span className="inline-flex min-w-0 items-center gap-1">
                          <FolderOpen className="size-3 shrink-0" />
                          <span className="truncate">{attachedWorkspaceLabel}</span>
                        </span>
                      ) : null}
                    </div>
                    {effectiveLinearDisplayProperties.has('assignee') ? (
                      <span className="shrink-0">
                        <LinearBoardAssignee assignee={issue.assignee} />
                      </span>
                    ) : null}
                  </div>
                  {effectiveLinearDisplayProperties.has('labels') && issue.labels.length > 0 ? (
                    <div className="flex min-w-0 flex-wrap items-center gap-1">
                      {labels.map((label) => (
                        <StatusBadge key={label} variant="tag" className="max-w-28">
                          <span className="truncate">{label}</span>
                        </StatusBadge>
                      ))}
                      <BadgeOverflow
                        variant="tag"
                        focusable={false}
                        hidden={issue.labels.slice(labels.length)}
                      />
                    </div>
                  ) : null}
                </div>
              )
            })}
          </div>
        </section>
      ))}
    </div>
  )
}
