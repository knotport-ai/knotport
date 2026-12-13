import React from 'react'
import type { Translate } from '@/i18n/use-translate'
import type { Automation } from '../../../../shared/automations/automation-definition'
import { AutomationsPageBreadcrumb, type AutomationsCrumb } from './AutomationsPageBreadcrumb'
import { AutomationStatusBadge } from './details/AutomationStatusBadge'
import type { AutomationHostCatalogEntry } from './hosts/automation-host-catalog-types'

/** The crumbs every Automations sub-page builds its path from; the current automation carries its status. */
export function automationsPageCrumbs({
  t,
  selected,
  selectedHost,
  showList,
  showSelectedAutomation
}: {
  t: Translate
  selected: Automation | null
  selectedHost: Pick<AutomationHostCatalogEntry, 'servedBy'> | null
  showList: () => void
  showSelectedAutomation: () => void
}): {
  rootCrumb: AutomationsCrumb
  automationCrumb: (current: boolean) => AutomationsCrumb | null
  crumbs: (...items: (AutomationsCrumb | null)[]) => React.ReactNode
} {
  return {
    rootCrumb: {
      key: 'root',
      label: t('auto.components.automations.AutomationsPage.77c2778945', 'Automations'),
      onSelect: showList
    },
    automationCrumb: (current) =>
      selected
        ? {
            key: 'automation',
            label: selected.name,
            onSelect: current ? undefined : () => showSelectedAutomation(),
            status: current ? (
              <AutomationStatusBadge automation={selected} host={selectedHost} />
            ) : undefined
          }
        : null,
    crumbs: (...items) => <AutomationsPageBreadcrumb items={items} />
  }
}
