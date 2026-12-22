import React, { useState } from 'react'
import { LoaderCircle, Terminal } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { useSettingsTargetReveal } from '@/components/settings/section-layout/settings-target-highlight'
import { ConnectionDetailRow } from '../presentation/ConnectionDetailRow'
import {
  cliIntegrationStatusLabel,
  GitHubCliSetupInstructions,
  ProviderAccountScopeDetails
} from './cli-source-control-integration-cards'
import { usePreflightCardStatuses } from './source-control-preflight-card-status'

/** The GitHub CLI behind PR reviews and checks, inside GitHub's open row in Connections. */
export function GitHubCliEmbeddedDetails(): React.JSX.Element {
  const t = useTranslate()
  const { statuses, unavailable, host, refresh } = usePreflightCardStatuses('gh')
  const status = unavailable ? 'unavailable' : statuses.ghStatus
  const [open, setOpen] = useState(false)
  const revealRef = useSettingsTargetReveal<HTMLDivElement>(() => setOpen(true))

  return (
    <div ref={revealRef} data-testid="github-cli-subrow" className="mt-3">
      <ConnectionDetailRow
        icon={<Terminal />}
        name={t('settings.integrations.githubCliSubrowTitle', 'PR reviews and checks (gh CLI)')}
        detail={
          status === 'checking' ? (
            <LoaderCircle className="size-3 animate-spin" />
          ) : (
            cliIntegrationStatusLabel(status, t)
          )
        }
        open={open}
        onOpenChange={setOpen}
      >
        <ProviderAccountScopeDetails host={host} embedded>
          <GitHubCliSetupInstructions status={status} refresh={refresh} />
        </ProviderAccountScopeDetails>
      </ConnectionDetailRow>
    </div>
  )
}

/** The gh CLI's sign-in on GitHub's own line, so it reads without opening the row. */
export function GitHubCliNote(): React.JSX.Element | null {
  const t = useTranslate()
  const { statuses, unavailable } = usePreflightCardStatuses('gh')
  return !unavailable && statuses.ghStatus === 'connected' ? (
    <> · {t('settings.connections.ghCliConnected', 'gh CLI connected')}</>
  ) : null
}
