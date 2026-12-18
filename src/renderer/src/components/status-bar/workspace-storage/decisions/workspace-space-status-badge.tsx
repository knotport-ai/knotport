import { Loader2 } from 'lucide-react'
import type { WorkspaceSpaceWorktree } from '../../../../../../shared/workspace-disk-space/workspace-space-types'
import { StatusBadge } from '../../../ui/status-badge'
import { getWorkspaceSpaceStatusLabel } from '../workspace-space-format'
import { useTranslate } from '@/i18n/use-translate'
import type { WorkspaceDecisionDetails } from './workspace-space-decision-details'
import type { WorkspaceSpaceDeleteState } from '../manager/workspace-space-manager-state-types'

export function WorkspaceSpaceStatusBadge({
  worktree,
  decisionDetails,
  deleteState
}: {
  worktree: WorkspaceSpaceWorktree
  decisionDetails?: WorkspaceDecisionDetails
  deleteState?: WorkspaceSpaceDeleteState
}): React.JSX.Element {
  const t = useTranslate()
  if (deleteState?.isDeleting) {
    return (
      <StatusBadge variant="wash" busy>
        <Loader2 className="size-3 animate-spin" />
        {t('auto.components.status.bar.WorkspaceSpaceManagerPanel.33653dbac2', 'Deleting')}
      </StatusBadge>
    )
  }
  if (deleteState?.error) {
    return (
      <StatusBadge variant="wash" tone="error">
        {t('auto.components.status.bar.WorkspaceSpaceManagerPanel.39801484e0', 'Failed')}
      </StatusBadge>
    )
  }
  if (worktree.status !== 'ok') {
    return (
      <StatusBadge variant="wash" tone="error">
        {getWorkspaceSpaceStatusLabel(worktree.status, t)}
      </StatusBadge>
    )
  }
  if (worktree.isMainWorktree) {
    return (
      <StatusBadge variant="wash">
        {t('auto.components.status.bar.WorkspaceSpaceManagerPanel.2b501ee391', 'Keep: main')}
      </StatusBadge>
    )
  }
  if (decisionDetails?.isActive) {
    return (
      <StatusBadge variant="wash">
        {t('auto.components.status.bar.WorkspaceSpaceManagerPanel.7f7895514e', 'Keep: active')}
      </StatusBadge>
    )
  }
  if ((decisionDetails?.changedFileCount ?? 0) > 0) {
    return (
      <StatusBadge variant="wash">
        {t(
          'auto.components.status.bar.WorkspaceSpaceManagerPanel.7ab8d7e2d7',
          'Keep: changed files'
        )}
      </StatusBadge>
    )
  }
  if (decisionDetails?.changedFileCount === null) {
    return (
      <StatusBadge variant="wash">
        {t(
          'auto.components.status.bar.WorkspaceSpaceManagerPanel.ec7b076a75',
          'Keep: git not checked'
        )}
      </StatusBadge>
    )
  }
  if ((decisionDetails?.dirtyEditorBufferCount ?? 0) > 0) {
    return (
      <StatusBadge variant="wash">
        {t(
          'auto.components.status.bar.WorkspaceSpaceManagerPanel.2055bc6a5a',
          'Keep: unsaved edits'
        )}
      </StatusBadge>
    )
  }
  if (
    (decisionDetails?.activeAgentCount ?? 0) > 0 ||
    (decisionDetails?.liveTerminalCount ?? 0) > 0 ||
    (decisionDetails?.browserTabCount ?? 0) > 0
  ) {
    return (
      <StatusBadge variant="wash">
        {t('auto.components.status.bar.WorkspaceSpaceManagerPanel.cbc343a7a8', 'Keep: in use')}
      </StatusBadge>
    )
  }
  if (
    decisionDetails?.reviewLabel ||
    decisionDetails?.issueLabel ||
    decisionDetails?.linearIssueLabel
  ) {
    return (
      <StatusBadge variant="wash">
        {t('auto.components.status.bar.WorkspaceSpaceManagerPanel.720870a18e', 'Keep: linked')}
      </StatusBadge>
    )
  }
  if (decisionDetails?.canOpenWorkspace === false) {
    return (
      <StatusBadge variant="wash">
        {t('workspaceSpace.status.notManaged', 'Not managed')}
      </StatusBadge>
    )
  }
  return (
    <StatusBadge variant="wash" tone="success">
      {t('auto.components.status.bar.WorkspaceSpaceManagerPanel.7d7745bb8f', 'Can delete')}
    </StatusBadge>
  )
}
