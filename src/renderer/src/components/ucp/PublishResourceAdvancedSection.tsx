// Collapsible advanced options and settlement policy controls for Service resources
// in PublishResourceDialog (hidden for read-only Content).
import { useEffect, useRef } from 'react'
import { ChevronRight, Lock } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { motionSafeScrollBehavior } from '@/hooks/theme/usePrefersReducedMotion'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { SettlementPolicy } from '../../../../shared/ucp/ucp-wire'

export const SETTLEMENT_OPTIONS: readonly SettlementPolicy[] = [
  'owner_approval',
  'auto_accept_below_threshold',
  'auto_accept'
]

function isSettlementPolicy(value: string): value is SettlementPolicy {
  return SETTLEMENT_OPTIONS.some((option) => option === value)
}

function settlementMeta(
  policy: SettlementPolicy,
  t: Translate
): { label: string; description: string } {
  switch (policy) {
    case 'owner_approval':
      return {
        label: t('ucp.publish.settlement.ownerApproval.label', 'Owner approval'),
        description: t(
          'ucp.publish.settlement.ownerApproval.desc',
          'Hold inventory and ask you to approve every order before capture.'
        )
      }
    case 'auto_accept_below_threshold':
      return {
        label: t('ucp.publish.settlement.threshold.label', 'Auto-accept under threshold'),
        description: t(
          'ucp.publish.settlement.threshold.desc',
          'Automatically confirm smaller orders; larger orders still ask you.'
        )
      }
    case 'auto_accept':
      return {
        label: t('ucp.publish.settlement.autoAccept.label', 'Auto-accept'),
        description: t(
          'ucp.publish.settlement.autoAccept.desc',
          'Automatically confirm in-stock orders without manual approval.'
        )
      }
  }
}

export function SettlementPolicySection({
  policy,
  onPolicyChange,
  currency,
  onCurrencyChange,
  thresholdMajor,
  onThresholdMajorChange,
  edgeCacheEnabled,
  onEdgeCacheChange,
  isPublic
}: {
  policy: SettlementPolicy
  onPolicyChange: (next: SettlementPolicy) => void
  currency: string
  onCurrencyChange: (next: string) => void
  thresholdMajor: string
  onThresholdMajorChange: (next: string) => void
  edgeCacheEnabled: boolean
  onEdgeCacheChange: (next: boolean) => void
  isPublic: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const activeMeta = settlementMeta(policy, t)
  const thresholdRowRef = useRef<HTMLDivElement>(null)
  const prevPolicyRef = useRef(policy)

  useEffect(() => {
    const prevPolicy = prevPolicyRef.current
    prevPolicyRef.current = policy
    if (policy !== 'auto_accept_below_threshold' || prevPolicy === 'auto_accept_below_threshold') {
      return
    }
    const rafId = requestAnimationFrame(() => {
      const target = thresholdRowRef.current
      if (target && typeof target.scrollIntoView === 'function') {
        target.scrollIntoView({ behavior: motionSafeScrollBehavior(), block: 'nearest' })
      }
    })
    return () => cancelAnimationFrame(rafId)
  }, [policy])

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="ucp-settlement-policy" variant="dialog-field">
          {t('ucp.publish.settlement.heading', 'Order settlement policy')}
        </Label>
        <Select
          value={policy}
          onValueChange={(next) => {
            if (isSettlementPolicy(next)) {
              onPolicyChange(next)
            }
          }}
        >
          <SelectTrigger id="ucp-settlement-policy" size="sm" data-settlement-select="">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {SETTLEMENT_OPTIONS.map((option) => {
              const meta = settlementMeta(option, t)
              return (
                <SelectItem key={option} value={option} data-settlement-option={option}>
                  {meta.label}
                </SelectItem>
              )
            })}
          </SelectContent>
        </Select>
        <p className="text-2xs leading-snug text-muted-foreground">{activeMeta.description}</p>

        {policy === 'auto_accept_below_threshold' ? (
          <div ref={thresholdRowRef} className="grid grid-cols-3 gap-2 pt-1">
            <div className="flex flex-col gap-1">
              <Label htmlFor="ucp-currency" variant="settings">
                {t('ucp.publish.settlement.currency', 'Currency')}
              </Label>
              <Input
                id="ucp-currency"
                variant="code"
                density="compact"
                value={currency}
                maxLength={3}
                onChange={(e) => onCurrencyChange(e.target.value.toUpperCase())}
              />
            </div>
            <div className="col-span-2 flex flex-col gap-1">
              <Label htmlFor="ucp-threshold" variant="settings">
                {t('ucp.publish.settlement.maxAmount', 'Auto-accept threshold')}
              </Label>
              <Input
                id="ucp-threshold"
                variant="code"
                density="compact"
                type="number"
                min="0"
                step="0.01"
                value={thresholdMajor}
                onChange={(e) => onThresholdMajorChange(e.target.value)}
                placeholder="50.00"
              />
            </div>
          </div>
        ) : null}
      </div>

      <div className="flex items-start justify-between gap-3 rounded-md border border-border px-2.5 py-2">
        <div className="flex flex-col gap-0.5">
          <Label htmlFor="ucp-edge-cache" variant="dialog-field">
            {t('ucp.publish.edgeCache.label', 'Offline read-only edge catalog cache')}
          </Label>
          <p className="text-2xs leading-snug text-muted-foreground">
            {isPublic
              ? t(
                  'ucp.publish.edgeCache.publicDesc',
                  'Keep a signed read-only catalog available while your computer sleeps. Checkout and inventory reservation still require your personal node to be online.'
                )
              : t(
                  'ucp.publish.edgeCache.privateDesc',
                  'Off by default for private and group resources. Checkout and inventory reservation always require your personal node to be online.'
                )}
          </p>
        </div>
        <Switch
          id="ucp-edge-cache"
          checked={edgeCacheEnabled}
          onCheckedChange={onEdgeCacheChange}
          aria-label={t('ucp.publish.edgeCache.label', 'Offline read-only edge catalog cache')}
        />
      </div>
    </div>
  )
}

export function PublishResourceAdvancedSection({
  advancedOpen,
  onToggleAdvanced,
  advancedSummary,
  settlementPolicy,
  onSettlementPolicyChange,
  currency,
  onCurrencyChange,
  thresholdMajor,
  onThresholdMajorChange,
  edgeCacheEnabled,
  onEdgeCacheChange,
  isPublic
}: {
  advancedOpen: boolean
  onToggleAdvanced: () => void
  advancedSummary: string
  settlementPolicy: SettlementPolicy
  onSettlementPolicyChange: (next: SettlementPolicy) => void
  currency: string
  onCurrencyChange: (next: string) => void
  thresholdMajor: string
  onThresholdMajorChange: (next: string) => void
  edgeCacheEnabled: boolean
  onEdgeCacheChange: (next: boolean) => void
  isPublic: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const contentRef = useRef<HTMLDivElement>(null)
  const prevAdvancedOpenRef = useRef(advancedOpen)

  useEffect(() => {
    const wasOpen = prevAdvancedOpenRef.current
    prevAdvancedOpenRef.current = advancedOpen
    if (!advancedOpen || wasOpen) {
      return
    }
    const rafId = requestAnimationFrame(() => {
      const target = contentRef.current
      if (target && typeof target.scrollIntoView === 'function') {
        target.scrollIntoView({ behavior: motionSafeScrollBehavior(), block: 'nearest' })
      }
    })
    return () => cancelAnimationFrame(rafId)
  }, [advancedOpen])

  return (
    <div className="border-t border-border/70 pt-2">
      <button
        type="button"
        data-ucp-advanced-toggle=""
        aria-expanded={advancedOpen}
        aria-controls={advancedOpen ? 'ucp-advanced-options-panel' : undefined}
        onClick={onToggleAdvanced}
        className="flex w-full items-center justify-between gap-2 rounded-md py-1 text-left text-xs font-medium text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
      >
        <span className="flex items-center gap-1.5">
          <ChevronRight
            className={cn(
              'size-3.5 shrink-0 transition-transform motion-reduce:transition-none',
              advancedOpen && 'rotate-90'
            )}
            aria-hidden
          />
          <span>{t('ucp.publish.advancedOptions', 'Advanced options')}</span>
        </span>
        {!advancedOpen ? (
          <span className="truncate text-2xs font-normal text-muted-foreground">
            {advancedSummary}
          </span>
        ) : null}
      </button>

      {advancedOpen ? (
        <div
          ref={contentRef}
          id="ucp-advanced-options-panel"
          data-ucp-advanced-content=""
          className="mt-2.5 flex flex-col gap-3 pb-2"
        >
          <SettlementPolicySection
            policy={settlementPolicy}
            onPolicyChange={onSettlementPolicyChange}
            currency={currency}
            onCurrencyChange={onCurrencyChange}
            thresholdMajor={thresholdMajor}
            onThresholdMajorChange={onThresholdMajorChange}
            edgeCacheEnabled={edgeCacheEnabled}
            onEdgeCacheChange={onEdgeCacheChange}
            isPublic={isPublic}
          />

          <div className="flex items-center gap-1.5 text-2xs text-muted-foreground">
            <Lock className="size-3 shrink-0" aria-hidden />
            <span>
              {t(
                'ucp.publish.localPathPrivacy',
                'Local file paths and private backing data stay on this computer and are never uploaded.'
              )}
            </span>
          </div>
        </div>
      ) : null}
    </div>
  )
}
