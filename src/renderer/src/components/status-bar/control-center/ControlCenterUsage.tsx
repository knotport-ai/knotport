import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'
import { AntigravitySwitcherMenu } from '../accounts/AntigravitySwitcherMenu'
import { ClaudeSwitcherMenu } from '../accounts/ClaudeSwitcherMenu'
import { CodexSwitcherMenu } from '../accounts/CodexSwitcherMenu'
import type { StatusBarController } from '../composition/use-status-bar-controller'
import { ProviderDetailsMenu } from '../usage/ProviderDetailsMenu'
import { UsageRosterPanel } from '../usage/UsageRosterPanel'
import { isOwnerNotSetUpPlaceholder } from '../usage/owner-usage-rate-limits'

/** One line per agent; each opens its limits and accounts beside the control center. */
export function ControlCenterUsage({
  controller
}: {
  controller: StatusBarController
}): React.JSX.Element {
  const t = useTranslate()
  const {
    anyFetching,
    canSignInFromUsageRow,
    handleManageAccounts,
    handleOpenProviderAccounts,
    handleRefresh,
    isRefreshing,
    ownerUsage,
    remoteOwner,
    rosterProviders,
    usagePercentageDisplay
  } = controller
  return (
    <UsageRosterPanel
      // Why: a WSL distro's accounts are managed on this device, so its rows stay actionable.
      actionsAvailable={
        remoteOwner === null ||
        remoteOwner.environmentId !== null ||
        remoteOwner.wslDistro !== undefined
      }
      providers={rosterProviders}
      display={usagePercentageDisplay}
      isRefreshing={isRefreshing || anyFetching}
      onRefresh={handleRefresh}
      onOpenProvider={handleOpenProviderAccounts}
      onSignIn={handleOpenProviderAccounts}
      canSignIn={canSignInFromUsageRow}
      empty={
        <DropdownMenuItem variant="status-row" onSelect={handleManageAccounts}>
          {remoteOwner
            ? t(
                'auto.components.status.bar.StatusBarUsageEmptyCta.remoteLabel',
                'No usage on {{host}}',
                { host: remoteOwner.label }
              )
            : t(
                'auto.components.status.bar.StatusBarUsageEmptyCta.d663430cf9',
                'Configure usage tracking'
              )}
        </DropdownMenuItem>
      }
      renderRow={(p, row) => {
        // Why: a placeholder has nothing to drill into; its row opens the host's accounts.
        if (isOwnerNotSetUpPlaceholder(p)) {
          return null
        }
        // Claude, Codex and Antigravity details also switch accounts.
        if (p.provider === 'claude') {
          return (
            <ClaudeSwitcherMenu claude={p} ownerUsage={ownerUsage} asSubmenu triggerContent={row} />
          )
        }
        if (p.provider === 'codex') {
          return (
            <CodexSwitcherMenu codex={p} ownerUsage={ownerUsage} asSubmenu triggerContent={row} />
          )
        }
        if (p.provider === 'antigravity') {
          return (
            <AntigravitySwitcherMenu
              antigravity={p}
              ownerUsage={ownerUsage}
              asSubmenu
              triggerContent={row}
            />
          )
        }
        return (
          <ProviderDetailsMenu
            provider={p}
            asSubmenu
            triggerContent={row}
            ariaLabel={t(
              'auto.components.status.bar.UsageRosterPanel.openDetails',
              'Open usage details'
            )}
          />
        )
      }}
    />
  )
}
