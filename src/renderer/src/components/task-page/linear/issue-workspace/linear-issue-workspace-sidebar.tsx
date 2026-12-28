import React from 'react'
import { FolderOpen } from 'lucide-react'

import '@/components/task-page/linear/item-drawer/LinearItemDrawer'
import { LinearIssueEditSection } from '@/components/task-page/linear/item-drawer/linear-item-drawer-edit-section'
import type { LinearEditState } from '@/components/task-page/linear/item-drawer/linear-item-drawer-types'
import { useTranslate } from '@/i18n/use-translate'
import type { LinearIssue } from '../../../../../../shared/linear/issue-types'
import type { TaskSourceContext } from '../../../../../../shared/work-items/task-source-context'
import { LinearIssueProjectSelector } from './linear-issue-project-selector'
import { LinearIssueSidebarGroup } from './linear-issue-sidebar-group'

function LinearIssueWorkspaceAttachmentCard({
  label,
  onOpen
}: {
  label: string | null
  onOpen: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <LinearIssueSidebarGroup
      label={t('auto.components.LinearIssueWorkspace.workspaceSection', 'Workspace')}
    >
      <div>
        {label ? (
          <button
            type="button"
            onClick={onOpen}
            aria-label={t(
              'auto.components.LinearIssueWorkspace.openAttachedWorkspace',
              'Open workspace attached to issue'
            )}
            className="flex min-h-9 w-full min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-start text-sm text-muted-foreground transition hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          >
            <FolderOpen className="size-4 shrink-0" />
            <span className="min-w-0 flex-1 truncate">{label}</span>
          </button>
        ) : (
          <div className="px-2 py-1.5 text-sm text-muted-foreground">
            {t('auto.components.LinearIssueWorkspace.noWorkspaceYet', 'None yet')}
          </div>
        )}
      </div>
    </LinearIssueSidebarGroup>
  )
}

export function LinearIssueWorkspaceSidebar({
  issue,
  editState,
  attachedWorkspaceLabel,
  onOpenAttachedWorkspace,
  sourceContext
}: {
  issue: LinearIssue
  editState: LinearEditState
  attachedWorkspaceLabel: string | null
  onOpenAttachedWorkspace: () => void
  sourceContext?: TaskSourceContext | null
}): React.JSX.Element {
  return (
    // One fill for the whole sidebar; a hairline splits its groups.
    <aside className="@container/linear-side divide-y divide-settings-divider overflow-clip rounded-xl bg-surface-inner lg:sticky lg:top-6 lg:self-start">
      <LinearIssueEditSection
        issue={issue}
        editState={editState}
        layout="properties"
        sourceContext={sourceContext}
      />
      <LinearIssueProjectSelector issue={issue} sourceContext={sourceContext} />
      <LinearIssueWorkspaceAttachmentCard
        label={attachedWorkspaceLabel}
        onOpen={onOpenAttachedWorkspace}
      />
    </aside>
  )
}
