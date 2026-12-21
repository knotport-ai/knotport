import { ExternalLink } from 'lucide-react'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'
import { openClaudeUsageSettings } from '@/lib/provider-accounts/claude-usage-settings-link'

export function ClaudeUsageSettingsMenuItem({
  compact = false
}: {
  compact?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <DropdownMenuItem
      variant={compact ? 'status-row' : undefined}
      className={compact ? 'h-auto min-h-8' : undefined}
      onSelect={openClaudeUsageSettings}
    >
      <span className="min-w-0 flex-1 text-muted-foreground wrap-anywhere">
        {t('claudeUsage.openSettings', 'Usage & free resets on claude.ai')}
      </span>
      <ExternalLink aria-hidden="true" className="size-3.5 text-muted-foreground" />
    </DropdownMenuItem>
  )
}
