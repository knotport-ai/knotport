import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import { ListChecks } from '@/components/icons/motion-line-icons'
import { WeightStableLabel } from '@/components/ui/weight-stable-label'
import type { SettingsSetupGuideProgress } from '../setup-guide/settings-setup-guide-progress'

export function SettingsSetupGuideNavRow({
  progress,
  setupActive,
  onSelect
}: {
  progress: SettingsSetupGuideProgress
  setupActive: boolean
  onSelect: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <button
      type="button"
      aria-current={setupActive ? 'page' : undefined}
      aria-label={
        progress.ready
          ? t(
              'quickTips.settingsNav.ariaLabel',
              'Quick tips, {{value0}} of {{value1}} done. Show guide.',
              { value0: progress.doneCount, value1: progress.total }
            )
          : undefined
      }
      onClick={onSelect}
      className={cn(
        'flex min-h-7 w-full items-center gap-2 rounded-lg px-3 py-1 text-left text-sm outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-worktree-sidebar-ring/50',
        setupActive
          ? 'bg-worktree-sidebar-accent font-semibold text-worktree-sidebar-accent-foreground'
          : 'font-medium text-worktree-sidebar-foreground/80 hover:bg-worktree-sidebar-foreground/8 hover:text-worktree-sidebar-foreground'
      )}
    >
      <ListChecks
        aria-hidden="true"
        className="size-4 shrink-0 text-muted-foreground"
        strokeWidth={1.65}
      />
      <WeightStableLabel block truncate className="min-w-0 flex-1">
        {t('quickTips.settingsNav.label', 'Quick tips')}
      </WeightStableLabel>
    </button>
  )
}
