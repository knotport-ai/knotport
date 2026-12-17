import React, { useState } from 'react'
import { ChevronRight, LoaderCircle, Terminal } from 'lucide-react'
import { StatusBadge } from '@/components/ui/status-badge'
import { Collapse } from '@/components/ui/collapse'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { useSettingsTargetReveal } from '@/components/settings/section-layout/settings-target-highlight'
import {
  cliIntegrationStatusLabel,
  GitHubCliSetupInstructions,
  ProviderAccountScopeDetails
} from './cli-source-control-integration-cards'
import { usePreflightCardStatuses } from './source-control-preflight-card-status'

/** Compact GitHub CLI / PR review status embedded inside the unified GitHub row in Integrations. */
export function GitHubCliEmbeddedDetails(): React.JSX.Element {
  const t = useTranslate()
  const { statuses, unavailable, host, refresh } = usePreflightCardStatuses('gh')
  const status = unavailable ? 'unavailable' : statuses.ghStatus
  const connected = status === 'connected'
  const [open, setOpen] = useState(false)
  const revealRef = useSettingsTargetReveal<HTMLDivElement>(() => setOpen(true))

  return (
    <div ref={revealRef} data-testid="github-cli-subrow" className="mt-2 ml-8">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((current) => !current)}
          className="flex min-w-0 flex-1 items-center gap-2 text-left text-xs text-muted-foreground transition-colors hover:text-foreground"
        >
          <ChevronRight
            aria-hidden="true"
            className={cn('size-3.5 shrink-0 transition-transform', open && 'rotate-90')}
          />
          <Terminal className="size-3.5 shrink-0" aria-hidden="true" />
          <span className="truncate font-medium text-foreground">
            {t('settings.integrations.githubCliSubrowTitle', 'PR reviews and checks (gh CLI)')}
          </span>
        </button>
        {status === 'checking' ? (
          <LoaderCircle className="size-3.5 shrink-0 animate-spin text-muted-foreground" />
        ) : (
          <StatusBadge tone={connected ? 'success' : 'neutral'}>
            {cliIntegrationStatusLabel(status, t)}
          </StatusBadge>
        )}
      </div>

      <Collapse open={open} keepMounted>
        <ProviderAccountScopeDetails host={host} embedded>
          <GitHubCliSetupInstructions status={status} refresh={refresh} />
        </ProviderAccountScopeDetails>
      </Collapse>
    </div>
  )
}
