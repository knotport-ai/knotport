import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import { SetupGuideProgressRing } from '../../setup-guide/SetupGuideProgressRing'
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
      aria-label={t(
        'quickTips.settingsNav.ariaLabel',
        'Quick tips, {{value0}} of {{value1}} done. Show guide.',
        { value0: progress.doneCount, value1: progress.total }
      )}
      onClick={onSelect}
      className={cn(
        'flex min-h-7 w-full items-center gap-2 rounded-lg px-3 py-1 text-left outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-worktree-sidebar-ring/50',
        setupActive
          ? 'bg-worktree-sidebar-accent font-medium text-worktree-sidebar-accent-foreground'
          : 'text-worktree-sidebar-foreground/80 hover:bg-worktree-sidebar-foreground/8 hover:text-worktree-sidebar-foreground'
      )}
    >
      <SetupGuideProgressRing
        done={progress.doneCount}
        total={progress.total}
        sizeClassName="size-4"
        tooltipLabel={t(
          'auto.components.settings.SettingsSidebar.progressComplete',
          '{{value0}}/{{value1}} complete',
          { value0: progress.doneCount, value1: progress.total }
        )}
      />
      <span className="min-w-0 flex-1 truncate text-sm font-medium">
        {t('quickTips.settingsNav.label', 'Quick tips')}
      </span>
    </button>
  )
}
