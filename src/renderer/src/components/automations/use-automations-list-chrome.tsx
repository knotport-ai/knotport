import type React from 'react'
import { RailPageNav } from '@/components/rail-page/RailPageToolbar'
import { useTranslate } from '@/i18n/use-translate'
import { ExternalAutomationUncheckedHostsLine } from './external/ExternalAutomationUncheckedHostsLine'
import { externalAutomationScopeKey } from './external/external-automation-scope-keys'
import type { AutomationsPageController } from './use-automations-page-controller'

/** Identical 16px (`px-4`) outer horizontal gutter across every band and row on the Automations page. */
export const AUTOMATIONS_RAIL_PAGE_CLASS = '[--rail-page-gutter:16px]'
/** Flush desktop header band matching the standard 52px rail-page header height. */
export const AUTOMATIONS_HEADER_BAND_CLASS = 'border-b-0'
export const AUTOMATIONS_HEADING_PROPS = { className: 'text-foreground' } as const
/** Sub-tab typography (`13px` medium). */
export const AUTOMATIONS_NAV_ITEM_CLASS = 'text-xs'
/** The title and tab bands sit flush: spacing, not rules, separates them from the list below. */
export const AUTOMATIONS_FLUSH_BAND_CLASS = 'border-b-0'
/** The tab band over the list: flush so notices and column headers keep tight vertical rhythm. */
export const AUTOMATIONS_FLUSH_TABS_CLASS = 'border-b-0'

export function useAutomationsListChrome(controller: AutomationsPageController) {
  const t = useTranslate()
  const { local, list, navigation } = controller
  const { hostCatalog } = list
  const { isLoading } = local
  const label = t('auto.components.automations.AutomationsPage.77c2778945', 'Automations')
  const allHostsLoaded =
    hostCatalog.resolution.effective.kind === 'all' &&
    !local.listFilter.hostStableKeys?.length &&
    hostCatalog.loadCounts.failedHostCount === 0 &&
    hostCatalog.entries.every(
      (entry) =>
        entry.catalogState === 'removed' ||
        (entry.catalogState === 'authoritative' && entry.authorityHealth === 'fresh')
    )
  const count =
    !isLoading &&
    allHostsLoaded &&
    !list.scopedExternal.loading &&
    list.scopedExternal.failures.length === 0 &&
    !list.externalManagersUnchecked
      ? // Every listed automation, before search and filters (waits are never listed).
        list.searchCounts.hostRowCount
      : null
  const tabs = (current: 'automations' | 'runs'): React.ReactNode => (
    <RailPageNav
      label={label}
      itemClassName={AUTOMATIONS_NAV_ITEM_CLASS}
      items={[
        {
          key: 'automations',
          label,
          current: current === 'automations',
          onSelect: navigation.showList
        },
        {
          key: 'runs',
          label: t('auto.components.automations.AutomationListToolbar.runs', 'Runs'),
          current: current === 'runs',
          itemProps: { 'data-contextual-tour-target': 'automations-runs' },
          onSelect: () => {
            hostCatalog.selectHost({ kind: 'all' })
            navigation.showRuns()
          }
        }
      ]}
    />
  )
  const uncheckedHostsControl = (
    focusFallbackRef: React.RefObject<HTMLElement | null>
  ): React.ReactNode => (
    <ExternalAutomationUncheckedHostsLine
      summary={list.externalManagersUnchecked}
      focusFallbackRef={focusFallbackRef}
      onRetry={() => {
        for (const host of list.externalManagersUnchecked?.hosts ?? []) {
          if (host.entry) {
            hostCatalog.recover('retry', host.entry)
          }
        }
        void controller.pageRefresh.refresh({
          refreshExternalScopeKeys: list.scopedExternal.failures.map((failure) =>
            externalAutomationScopeKey(failure.scope)
          )
        })
      }}
    />
  )
  return { label, count, tabs, uncheckedHostsControl }
}
