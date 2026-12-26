// Resource Detail & Inspector dialog opened by `knotport://` deep links or by clicking
// a published resource in Network / My artifacts.
import { useCallback, useEffect, useState } from 'react'
import { Check, Copy, Globe, Loader2, Package } from 'lucide-react'
import { CopilotBotIcon } from '@/components/icons/CopilotBotIcon'
import { toast } from 'sonner'
import { useAppStore } from '@/store'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { useTranslate } from '@/i18n/use-translate'
import { closeUcpDeepLink, type UcpDeepLinkTarget } from '@/lib/ucp-deep-link'
import { resolvePublishTaxonomy } from '../../../../shared/ucp/publish-taxonomy'
import { resolvePublishedResourceAddresses } from '../../../../shared/ucp/ucp-resource-defaults'
import type {
  NetworkResource,
  ResolvedResource,
  ResourceAnalytics,
  StoreProductPublic,
  UcpUpdateResourceInput,
  VerifyCustomDomainResult
} from '../../../../shared/ucp/ucp-wire'
import type { CustomDomainAgentHandoffPayload } from './custom-domain-agent-handoff'
import { InspectorCustomDomainSection } from './InspectorCustomDomainSection'
import { ResourceAnalyticsSection, type AnalyticsWindowDays } from './ResourceAnalyticsSection'
import { formatKnotportNetworkError } from './ucp-error-message'
import {
  formatMinorCurrency,
  getDeliveryInterfaceLabel,
  getPublishCategoryLabel,
  getPublishSubtypeLabel,
  getSettlementPolicyLabel,
  getVisibilityLabel
} from './ucp-format'
import { ucpRpc } from './ucp-rpc'
import { UcpCapabilityChips } from './UcpCapabilityChips'

export type UcpResourceInspectorDialogProps = {
  open: boolean
  target?: UcpDeepLinkTarget | null
  initialResource?: NetworkResource | null
  isOwner?: boolean
  onOpenChange?: (open: boolean) => void
  onResourceUpdated?: (resource: NetworkResource) => void
  resolveUri?: (uri: string, token?: string) => Promise<ResolvedResource>
  updateResource?: (resourceId: string, patch: UcpUpdateResourceInput) => Promise<NetworkResource>
  verifyDomain?: (resourceId: string) => Promise<VerifyCustomDomainResult>
  getResourceAnalytics?: (
    resourceId: string,
    days?: AnalyticsWindowDays
  ) => Promise<ResourceAnalytics>
  onDelegateDnsToAgent?: (payload: CustomDomainAgentHandoffPayload) => void | Promise<void>
  onStartWithBot?: (resolved: ResolvedResource) => void | Promise<void>
}

/** A resource the server sent without addresses shows none, rather than a guessed one that does not resolve. */
function buildResolvedFromResource(resource: NetworkResource): ResolvedResource {
  const addresses = resolvePublishedResourceAddresses(resource)
  return {
    resource,
    canonical_uri: addresses.canonicalUri ?? '',
    https_url: addresses.httpsUrl ?? '',
    ucp_profile_url: addresses.ucpProfileUrl ?? '',
    host_online: true,
    catalog_edge_cache: null
  }
}

export function UcpResourceInspectorDialog({
  open,
  target = null,
  initialResource = null,
  isOwner = false,
  onOpenChange,
  onResourceUpdated,
  resolveUri = ucpRpc.resolveUri,
  updateResource = ucpRpc.updateResource,
  verifyDomain = ucpRpc.verifyDomain,
  getResourceAnalytics = ucpRpc.getResourceAnalytics,
  onDelegateDnsToAgent,
  onStartWithBot
}: UcpResourceInspectorDialogProps): React.JSX.Element {
  const t = useTranslate()
  const viewerAccountId = useAppStore((s) => s.knotportProfileAuthStatus?.cloud?.userId ?? null)
  const [loading, setLoading] = useState(!initialResource)
  const [error, setError] = useState<string | null>(null)
  const [resolved, setResolved] = useState<ResolvedResource | null>(() =>
    initialResource ? buildResolvedFromResource(initialResource) : null
  )
  const [copiedKey, setCopiedKey] = useState<'knotport' | 'https' | null>(null)
  const [analyticsDays, setAnalyticsDays] = useState<AnalyticsWindowDays>(7)
  const [analytics, setAnalytics] = useState<ResourceAnalytics | null>(null)
  const [analyticsLoading, setAnalyticsLoading] = useState(false)
  const [analyticsError, setAnalyticsError] = useState<string | null>(null)
  const [analyticsAllowed, setAnalyticsAllowed] = useState(isOwner)

  useEffect(() => {
    if (!open) {
      return
    }
    if (initialResource) {
      setResolved(buildResolvedFromResource(initialResource))
      setLoading(false)
      setError(null)
      setAnalyticsAllowed(isOwner)
      return
    }
    if (!target) {
      setLoading(false)
      return
    }
    let cancelled = false
    setLoading(true)
    setError(null)
    void resolveUri(target.formatted.knotportUri, target.token)
      .then((res) => {
        if (!cancelled) {
          setResolved(res)
          setLoading(false)
          if (isOwner || (viewerAccountId && res.resource.owner_account_id === viewerAccountId)) {
            setAnalyticsAllowed(true)
          }
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(formatKnotportNetworkError(err, 'inspect', t))
          setLoading(false)
        }
      })
    return () => {
      cancelled = true
    }
  }, [initialResource, isOwner, open, resolveUri, t, target, viewerAccountId])

  const activeResource = resolved?.resource ?? null
  const resourceId = activeResource?.resource_id ?? null
  // Ownership comes from the caller or the signed-in account, never from fields a listing happens to carry.
  const canManage =
    isOwner || (viewerAccountId !== null && activeResource?.owner_account_id === viewerAccountId)

  const loadAnalytics = useCallback(
    async (id: string, days: AnalyticsWindowDays) => {
      setAnalyticsLoading(true)
      setAnalyticsError(null)
      try {
        setAnalytics(await getResourceAnalytics(id, days))
        setAnalyticsAllowed(true)
      } catch (err) {
        const raw = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase()
        if (!canManage && (raw.includes('403') || raw.includes('forbidden'))) {
          setAnalyticsAllowed(false)
          setAnalytics(null)
        } else {
          setAnalyticsError(formatKnotportNetworkError(err, 'analytics', t))
        }
      } finally {
        setAnalyticsLoading(false)
      }
    },
    [canManage, getResourceAnalytics, t]
  )

  useEffect(() => {
    if (!open || !resourceId || (!canManage && !analyticsAllowed)) {
      return
    }
    void loadAnalytics(resourceId, analyticsDays)
  }, [analyticsAllowed, analyticsDays, canManage, loadAnalytics, open, resourceId])

  const handleOpenChange = (next: boolean): void => {
    if (!next && target) {
      closeUcpDeepLink()
    }
    onOpenChange?.(next)
  }

  const copyAddress = async (kind: 'knotport' | 'https', value: string): Promise<void> => {
    try {
      const write = window.api?.ui?.writeClipboardText
        ? window.api.ui.writeClipboardText(value)
        : navigator.clipboard?.writeText(value)
      await Promise.resolve(write)
      setCopiedKey(kind)
      setTimeout(() => setCopiedKey(null), 1_500)
    } catch {
      toast.error(t('ucp.common.copyFailed', 'Could not copy address'))
    }
  }

  const handleResourceUpdated = (updated: NetworkResource): void => {
    setResolved((prev) => (prev ? { ...prev, resource: updated } : prev))
    onResourceUpdated?.(updated)
  }

  const products: readonly StoreProductPublic[] = resolved?.catalog_edge_cache?.products ?? []
  const subtitleUri =
    resolved?.canonical_uri ?? target?.formatted.knotportUri ?? initialResource?.canonical_uri ?? ''
  const taxonomy = activeResource ? resolvePublishTaxonomy(activeResource) : null

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-xl" scrollable>
        <DialogHeader>
          <DialogTitle>
            <span className="inline-flex items-center gap-2">
              <Globe className="size-4 text-muted-foreground" aria-hidden />
              <span>
                {activeResource?.title ??
                  t('ucp.inspector.title', 'Inspect Knotport Network resource')}
              </span>
            </span>
          </DialogTitle>
          {subtitleUri ? (
            <DialogDescription>
              <span className="font-mono text-xs">{subtitleUri}</span>
            </DialogDescription>
          ) : null}
        </DialogHeader>

        {loading ? (
          <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" aria-hidden />
            <span>{t('ucp.inspector.loading', 'Resolving resource manifest…')}</span>
          </div>
        ) : error ? (
          <div
            role="alert"
            className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2.5 text-sm text-destructive"
          >
            {error}
          </div>
        ) : resolved && activeResource ? (
          <div className="flex flex-col gap-3.5">
            {activeResource.summary ? (
              <p className="text-xs leading-relaxed text-muted-foreground">
                {activeResource.summary}
              </p>
            ) : null}

            <div className="flex flex-wrap items-center gap-1.5">
              {taxonomy ? (
                <Badge
                  variant="secondary"
                  data-inspector-taxonomy={`${taxonomy.category}:${taxonomy.subtype}`}
                >
                  {`${getPublishCategoryLabel(taxonomy.category, t)} · ${getPublishSubtypeLabel(taxonomy.subtype, t)}`}
                </Badge>
              ) : null}
              {taxonomy && taxonomy.category === 'service'
                ? taxonomy.deliveryInterfaces.map((iface) => (
                    <Badge key={iface} variant="outline" data-inspector-interface={iface}>
                      {getDeliveryInterfaceLabel(iface, t)}
                    </Badge>
                  ))
                : null}
              <Badge variant="outline">
                {getVisibilityLabel(activeResource.visibility_tier, t)}
              </Badge>
              {taxonomy?.supportsSettlement ? (
                <Badge variant="outline">
                  {getSettlementPolicyLabel(activeResource.settlement_policy, t)}
                </Badge>
              ) : null}
              <UcpCapabilityChips
                capabilities={activeResource.capabilities ?? []}
                offersUcp={
                  !taxonomy?.deliveryInterfaces.includes('ucp') &&
                  (activeResource.capabilities ?? []).some((c) => c.startsWith('dev.ucp.'))
                }
                limit={8}
              />
              <Badge variant={resolved.host_online ? 'secondary' : 'outline'}>
                {resolved.host_online
                  ? t('ucp.inspector.online', 'Host online')
                  : t('ucp.inspector.offline', 'Host offline')}
              </Badge>
            </div>

            {resolved.canonical_uri ? (
              <div className="flex flex-col gap-1.5 rounded-md border border-border bg-muted/30 p-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate font-mono text-xs text-foreground">
                    {resolved.canonical_uri}
                  </span>
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    onClick={() => void copyAddress('knotport', resolved.canonical_uri)}
                    aria-label={t('ucp.common.copyKnotportUri', 'Copy knotport address')}
                  >
                    {copiedKey === 'knotport' ? (
                      <Check className="size-3.5" aria-hidden />
                    ) : (
                      <Copy className="size-3.5" aria-hidden />
                    )}
                  </Button>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate font-mono text-2xs text-muted-foreground">
                    {resolved.https_url}
                  </span>
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    onClick={() => void copyAddress('https', resolved.https_url)}
                    aria-label={t('ucp.common.copyHttpsUrl', 'Copy HTTPS address')}
                  >
                    {copiedKey === 'https' ? (
                      <Check className="size-3.5" aria-hidden />
                    ) : (
                      <Copy className="size-3.5" aria-hidden />
                    )}
                  </Button>
                </div>
              </div>
            ) : (
              <p className="text-xs text-muted-foreground" data-inspector-no-address="">
                {t(
                  'ucp.inspector.noAddress',
                  'This resource has no address yet. Refresh after publishing finishes.'
                )}
              </p>
            )}

            <InspectorCustomDomainSection
              resource={activeResource}
              canonicalUri={resolved.canonical_uri}
              canManage={canManage}
              updateResource={updateResource}
              verifyDomain={verifyDomain}
              onResourceUpdated={handleResourceUpdated}
              onDelegateToAgent={onDelegateDnsToAgent}
              onCloseSurface={() => handleOpenChange(false)}
            />

            {canManage || analyticsAllowed ? (
              <ResourceAnalyticsSection
                analytics={analytics}
                days={analyticsDays}
                onDaysChange={setAnalyticsDays}
                loading={analyticsLoading}
                error={analyticsError}
                onRetry={
                  resourceId ? () => void loadAnalytics(resourceId, analyticsDays) : undefined
                }
              />
            ) : null}

            {products.length > 0 ? (
              <div className="flex flex-col gap-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
                  <Package className="size-3.5" aria-hidden />
                  <span>{t('ucp.inspector.catalogPreview', 'Catalog items')}</span>
                </div>
                <div className="divide-y divide-border rounded-md border border-border">
                  {products.slice(0, 5).map((product) => {
                    const firstVariant = product.variants[0]
                    return (
                      <div
                        key={product.product_id}
                        className="flex items-center justify-between gap-3 px-3 py-2 text-sm"
                      >
                        <div className="min-w-0">
                          <div className="truncate font-medium text-foreground">
                            {product.title}
                          </div>
                          {firstVariant ? (
                            <div className="text-xs text-muted-foreground">
                              {firstVariant.in_stock
                                ? t('ucp.inspector.inStockCount', '{{count}} in stock', {
                                    count: firstVariant.stock_available
                                  })
                                : t('ucp.inspector.outOfStock', 'Out of stock')}
                            </div>
                          ) : null}
                        </div>
                        {firstVariant ? (
                          <span className="shrink-0 font-mono text-xs font-medium text-foreground">
                            {formatMinorCurrency(firstVariant.price_minor, firstVariant.currency)}
                          </span>
                        ) : null}
                      </div>
                    )
                  })}
                </div>
              </div>
            ) : null}
          </div>
        ) : null}

        <DialogFooter>
          <Button type="button" variant="ghost" onClick={() => handleOpenChange(false)}>
            {t('ucp.common.close', 'Close')}
          </Button>
          {resolved && onStartWithBot ? (
            <Button
              type="button"
              data-inspector-start-with-bot=""
              onClick={() => {
                void onStartWithBot(resolved)
                handleOpenChange(false)
              }}
            >
              <CopilotBotIcon className="size-3.5" aria-hidden />
              {t('ucp.inspector.startWithBot', 'Start with Bot')}
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
