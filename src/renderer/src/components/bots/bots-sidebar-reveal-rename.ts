import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import { useAppStore } from '@/store'
import {
  botWorkerLineRowKey,
  type SidebarBotsRevealTarget
} from '../../../../shared/sidebar-list/sidebar-reveal-target'

/** The rename a "Reveal current" asked for, on the worker line it reached; says so when it reached none. */
export function beginRevealedLineRename(
  { worker }: SidebarBotsRevealTarget,
  lineRevealed: boolean
): void {
  if (worker && lineRevealed) {
    useAppStore.getState().setRenamingWorktreeId({
      worktreeId: worker.id,
      rowKey: botWorkerLineRowKey(worker.identity)
    })
    return
  }
  toast.info(
    translate(
      'sidebar.revealCurrent.renameUnlisted',
      'This workspace isn’t listed in the sidebar right now, so it can’t be renamed there.'
    )
  )
}
