import React from 'react'
import { StatusBadge } from '@/components/ui/status-badge'
import { useTranslate } from '@/i18n/use-translate'
import type { Automation } from '../../../../../shared/automations/automation-definition'
import type { AutomationHostCatalogEntry } from '../hosts/automation-host-catalog-types'

/** Whether an automation is scheduling: the shared small status marker beside its name. */
export function AutomationStatusBadge({
  automation,
  host
}: {
  automation: Pick<Automation, 'enabled'>
  /** The catalog entry it was listed from; a Knotport server serving that host means it must migrate. */
  host: Pick<AutomationHostCatalogEntry, 'servedBy'> | null | undefined
}): React.JSX.Element {
  const t = useTranslate()
  const needsMigration = Boolean(host?.servedBy)
  if (!automation.enabled) {
    return (
      <StatusBadge tone="neutral">
        {t('auto.components.automations.enablement.paused', 'Paused')}
      </StatusBadge>
    )
  }
  return needsMigration ? (
    <StatusBadge tone="warning">
      {t('auto.components.automations.AutomationDetail.needsMigration', 'Needs migration')}
    </StatusBadge>
  ) : (
    <StatusBadge tone="success">
      {t('auto.components.automations.AutomationDetail.active', 'Active')}
    </StatusBadge>
  )
}
