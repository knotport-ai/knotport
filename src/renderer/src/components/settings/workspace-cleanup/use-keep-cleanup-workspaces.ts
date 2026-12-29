import { useCallback } from 'react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import { getRuntimeTargetHostId } from '@/runtime/rpc/targets/runtime-client-target'
import { useAppStore } from '@/store'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../shared/execution-host/execution-host'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type { WorkspaceCleanupPreviewRow } from '../../../../../shared/workspace-cleanup/workspace-cleanup-run'

/**
 * Keeps workspaces from every rule; false, having said why, once one could not be kept. Pinned
 * workspaces are always kept, so Keep is a pin rather than a second keep list.
 */
export function useKeepCleanupWorkspaces(
  owner: RuntimeClientTarget
): (rows: WorkspaceCleanupPreviewRow[]) => Promise<boolean> {
  const t = useTranslate()
  const updateWorktreeMeta = useAppStore((state) => state.updateWorktreeMeta)
  return useCallback(
    async (rows) => {
      for (const row of rows) {
        const result = await updateWorktreeMeta(
          row.worktreeId,
          { isPinned: true },
          {
            executionHostId:
              owner.kind === 'environment'
                ? getRuntimeTargetHostId(owner)
                : (row.executionHostId ?? LOCAL_EXECUTION_HOST_ID)
          }
        )
        if (!result.ok) {
          toast.error(
            t('components.settings.workspaceCleanup.pinFailed', "Couldn't keep {{name}}.", {
              name: row.displayName
            }),
            { description: result.error }
          )
          return false
        }
      }
      return true
    },
    [owner, t, updateWorktreeMeta]
  )
}
