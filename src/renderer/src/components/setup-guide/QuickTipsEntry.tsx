import { CircleHelp } from 'lucide-react'
import { useAppStore } from '@/store/index'
import { useTranslate } from '@/i18n/use-translate'

export function QuickTipsEntry(): React.JSX.Element | null {
  const t = useTranslate()
  const ready = useAppStore((s) => s.persistedUIReady && s.workspaceSessionReady)
  const hidden = useAppStore((s) => s.setupGuideSidebarDismissed)
  const open = useAppStore((s) => s.activeModal === 'setup-guide')
  if (!ready || hidden) {
    return null
  }
  return (
    <div className="flex w-full items-center rounded-md text-[13px] font-medium tracking-tight text-worktree-sidebar-foreground/60 hover:bg-worktree-sidebar-foreground/8">
      <button
        type="button"
        data-contextual-tour-target="setup-guide-entry"
        className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-left"
        aria-expanded={open}
        onClick={() => {
          const state = useAppStore.getState()
          if (open) {
            state.closeModal()
          } else {
            state.openModal('setup-guide', { guide: 'chat', telemetrySource: 'sidebar' })
          }
        }}
      >
        <CircleHelp className="size-4" aria-hidden />
        {t('quickTips.sidebarEntry.label', 'Quick tips')}
      </button>
      <button
        type="button"
        className="mr-1 rounded px-1.5 py-1 text-xs hover:text-foreground"
        onClick={() => useAppStore.getState().setSetupGuideSidebarDismissed(true)}
      >
        {t('auto.components.sidebar.WorktreeVisibilitySourceList.hide', 'Hide')}
      </button>
    </div>
  )
}
