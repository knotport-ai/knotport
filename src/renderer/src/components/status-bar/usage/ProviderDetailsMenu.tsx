import React, { useRef } from 'react'
import { STATUS_POPOVER_PLACEMENT } from '@/components/status-bar/popover/status-popover-placement'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { useAppStore } from '../../../store'
import type { ProviderRateLimits } from '../../../../../shared/agent-usage/rate-limits/rate-limit-types'
import { normalizeUsagePercentageDisplay } from '../../../../../shared/agent-usage/display/usage-percentage-display'
import { ClaudeUsageHistory } from './ClaudeUsageHistory'
import { ClaudeUsageSettingsMenuItem } from './ClaudeUsageSettingsMenuItem'
import { ProviderPanel } from './provider-usage-panel'
import { ProviderIdentityCard } from '../accounts/ProviderIdentityCard'
import { CompactUsageAccountsContext } from '../accounts/AccountSwitchList'
import { UsageDisplayToggle } from './usage-meter'
import { ProviderLetterBadge, ProviderSegment } from './StatusBarProviderSegment'
import { STATUS_BAR_CONTEXT_MENU_EXEMPT_PROPS } from '../composition/status-bar-context-menu-policy'

export function ProviderDetailsMenu({
  provider,
  iconOnly = false,
  ariaLabel,
  topContent,
  open,
  onOpenChange,
  children,
  asSubmenu = false,
  triggerContent,
  trigger,
  accountLabel,
  panelFooter,
  usageSignInHint,
  accountStatus,
  variant = 'default'
}: {
  provider: ProviderRateLimits | null
  iconOnly?: boolean
  ariaLabel: string
  topContent?: React.ReactNode
  open?: boolean
  onOpenChange?: (open: boolean) => void
  children?: React.ReactNode
  // Drill into this provider from UsageRosterPanel using a full-width trigger row.
  asSubmenu?: boolean
  triggerContent?: React.ReactNode
  trigger?: React.ReactElement
  accountLabel?: string
  accountStatus?: React.ReactNode
  panelFooter?: React.ReactNode
  usageSignInHint?: string
  variant?: 'default' | 'account'
}): React.JSX.Element {
  const recordFeatureInteraction = useAppStore((s) => s.recordFeatureInteraction)
  const usagePercentageDisplay = normalizeUsagePercentageDisplay(
    useAppStore((s) => s.usagePercentageDisplay)
  )
  const menuFocusHandoff = useStatusBarMenuFocusHandoff()

  const handleOpenChange = (nextOpen: boolean): void => {
    if (nextOpen) {
      menuFocusHandoff.reset()
      recordFeatureInteraction('usage-tracking')
    }
    onOpenChange?.(nextOpen)
  }

  const showsClaudeUsage = provider?.provider === 'claude' && !accountStatus && !usageSignInHint

  const panelBody = (
    <>
      {topContent}
      {provider ? (
        <div className={asSubmenu ? 'px-2.5' : 'p-2'}>
          {variant === 'account' || asSubmenu ? (
            <ProviderIdentityCard
              p={provider}
              accountLabel={accountLabel}
              footer={panelFooter}
              usageSignInHint={usageSignInHint}
              statusContent={accountStatus}
              usagePercentageDisplay={usagePercentageDisplay}
              compact={asSubmenu}
              showAccount={variant === 'account'}
              inMenu
            />
          ) : (
            <ProviderPanel
              p={provider}
              usagePercentageDisplay={usagePercentageDisplay}
              headerAction={<UsageDisplayToggle asMenuItem />}
            />
          )}
          {showsClaudeUsage ? <ClaudeUsageHistory provider={provider} /> : null}
        </div>
      ) : null}
      {showsClaudeUsage && !provider.usageMetadata?.ownerNotSetUp ? (
        <ClaudeUsageSettingsMenuItem compact={asSubmenu} />
      ) : null}
      {children ? (
        <>
          {variant !== 'account' || !provider ? (
            <DropdownMenuSeparator className={asSubmenu ? 'mx-2' : undefined} />
          ) : null}
          {children}
        </>
      ) : null}
    </>
  )

  if (asSubmenu) {
    return (
      <DropdownMenuSub open={open} onOpenChange={handleOpenChange}>
        <DropdownMenuSubTrigger hideChevron variant="status-roster" className="w-full">
          {triggerContent}
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent
          {...STATUS_BAR_CONTEXT_MENU_EXEMPT_PROPS}
          collisionPadding={{ top: 8, bottom: 32, left: 8, right: 8 }}
          scrollable
          variant="picker"
          sideOffset={7}
          alignOffset={-8}
          surface="status"
          className="min-w-0 w-[min(352px,max(192px,calc(100vw-420px)),calc(100vw-16px))]"
        >
          <CompactUsageAccountsContext.Provider value>
            {panelBody}
          </CompactUsageAccountsContext.Provider>
        </DropdownMenuSubContent>
      </DropdownMenuSub>
    )
  }

  return (
    <DropdownMenu open={open} onOpenChange={handleOpenChange} modal={false}>
      <DropdownMenuTrigger asChild>
        {trigger ?? (
          <button
            type="button"
            className="inline-flex items-center cursor-pointer rounded px-1 py-0.5 hover:bg-accent/70"
            aria-label={ariaLabel}
          >
            {!provider ? null : iconOnly ? (
              <ProviderLetterBadge p={provider} />
            ) : (
              <ProviderSegment p={provider} display={usagePercentageDisplay} />
            )}
          </button>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent
        {...STATUS_BAR_CONTEXT_MENU_EXEMPT_PROPS}
        side="top"
        align="start"
        {...STATUS_POPOVER_PLACEMENT}
        className="w-[440px] max-w-[calc(100vw-1rem)]"
        onPointerDownOutside={menuFocusHandoff.onPointerDownOutside}
        onCloseAutoFocus={menuFocusHandoff.onCloseAutoFocus}
      >
        {panelBody}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function useStatusBarMenuFocusHandoff(): {
  reset: () => void
  onPointerDownOutside: () => void
  onCloseAutoFocus: (event: Event) => void
} {
  const skipCloseAutoFocusRef = useRef(false)
  return {
    reset: () => {
      skipCloseAutoFocusRef.current = false
    },
    onPointerDownOutside: () => {
      skipCloseAutoFocusRef.current = true
    },
    onCloseAutoFocus: (event) => {
      if (!skipCloseAutoFocusRef.current) {
        return
      }
      skipCloseAutoFocusRef.current = false
      // Why: Radix trigger restoration steals the first click from surfaces such as xterm.
      event.preventDefault()
    }
  }
}
