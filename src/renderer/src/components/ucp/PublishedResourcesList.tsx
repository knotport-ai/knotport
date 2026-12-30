// Compact list of published UCP resources with copyable `knotport://` and `https://` address chips,
// visibility & settlement badges, and Edit / Unpublish actions.
import { useState } from 'react'
import { BarChart3, Check, CheckCircle2, Copy, Eye, Globe, Pencil, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { SmartTruncate } from '@/components/ui/smart-truncate'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import {
  resolvePublishTaxonomy,
  type ServiceDeliveryInterface
} from '../../../../shared/ucp/publish-taxonomy'
import type { NetworkResource } from '../../../../shared/ucp/ucp-wire'
import {
  formatMinorCurrency,
  getDeliveryInterfaceLabel,
  getPublishSubtypeShortLabel,
  getSettlementPolicyLabel,
  getVisibilityLabel
} from './ucp-format'

const LIST_INTERFACE_CHIPS: readonly ServiceDeliveryInterface[] = ['skill', 'mcp', 'web']

export type PublishedResourcesListProps = {
  resources: readonly NetworkResource[]
  busyResourceId?: string | null
  onInspect?: (resource: NetworkResource) => void
  onEdit?: (resource: NetworkResource) => void
  onUnpublish?: (resource: NetworkResource) => void | Promise<void>
  onOpenAddress?: (uri: string) => void
  className?: string
}

export function PublishedResourcesList({
  resources,
  busyResourceId = null,
  onInspect,
  onEdit,
  onUnpublish,
  onOpenAddress,
  className
}: PublishedResourcesListProps): React.JSX.Element {
  const t = useTranslate()
  const [copiedId, setCopiedId] = useState<string | null>(null)

  const copyValue = (key: string, value: string): void => {
    void navigator.clipboard
      ?.writeText(value)
      .then(() => {
        setCopiedId(key)
        setTimeout(() => setCopiedId(null), 1_500)
      })
      .catch(() => {
        toast.error(t('ucp.common.copyFailed', 'Could not copy address'))
      })
  }

  if (resources.length === 0) {
    return (
      <div
        className={cn(
          'rounded-md border border-border px-3 py-3 text-xs text-muted-foreground',
          className
        )}
      >
        {t('ucp.list.empty', 'No published resources yet.')}
      </div>
    )
  }

  return (
    <div className={cn('flex flex-col gap-2', className)} data-ucp-published-list="">
      {resources.map((resource) => {
        const busy = busyResourceId === resource.resource_id
        const knotportUri = resource.canonical_uri ?? `knotport://u/${resource.resource_slug}`
        const httpsUrl = resource.https_url ?? null
        const knotportKey = `${resource.resource_id}:knotport`
        const httpsKey = `${resource.resource_id}:https`
        const taxonomy = resolvePublishTaxonomy(resource)
        const visibleInterfaces =
          taxonomy.category === 'service'
            ? taxonomy.deliveryInterfaces.filter((iface) => LIST_INTERFACE_CHIPS.includes(iface))
            : []

        return (
          <div
            key={resource.resource_id}
            data-ucp-resource-row={resource.resource_id}
            className="flex flex-col gap-2 rounded-lg border border-border bg-card px-3 py-2.5"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <Globe className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                  {onInspect ? (
                    <button
                      type="button"
                      onClick={() => onInspect(resource)}
                      className="truncate text-left text-xs font-semibold text-foreground hover:underline"
                    >
                      {resource.title}
                    </button>
                  ) : (
                    <span className="truncate text-xs font-semibold text-foreground">
                      {resource.title}
                    </span>
                  )}
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-1">
                  <Badge variant="compactMuted">
                    {getPublishSubtypeShortLabel(taxonomy.subtype, t)}
                  </Badge>
                  {visibleInterfaces.map((iface) => (
                    <Badge key={iface} variant="compactOutline">
                      {getDeliveryInterfaceLabel(iface, t)}
                    </Badge>
                  ))}
                  <Badge variant="compactOutline">
                    {getVisibilityLabel(resource.visibility_tier, t)}
                  </Badge>
                  {resource.custom_domain ? (
                    <Badge variant="compactSubtle">
                      <span className="inline-flex items-center gap-1 font-mono">
                        {resource.custom_domain_status === 'verified' ? (
                          <CheckCircle2 className="size-3 shrink-0" aria-hidden />
                        ) : null}
                        <span>{resource.custom_domain}</span>
                      </span>
                    </Badge>
                  ) : null}
                  {typeof resource.view_count === 'number' ? (
                    <Badge variant="compactOutline">
                      <span className="inline-flex items-center gap-1 tabular-nums">
                        <Eye className="size-3 shrink-0" aria-hidden />
                        {t('ucp.analytics.viewsCount', '{{count}} views', {
                          count: resource.view_count
                        })}
                      </span>
                    </Badge>
                  ) : null}
                  {taxonomy.supportsSettlement ? (
                    <Badge variant="compactOutline">
                      {resource.settlement_policy === 'auto_accept_below_threshold' &&
                      resource.auto_accept_max_amount != null
                        ? t('ucp.list.autoAcceptUnder', 'Auto-accept under {{amount}}', {
                            amount: formatMinorCurrency(
                              resource.auto_accept_max_amount,
                              resource.currency
                            )
                          })
                        : getSettlementPolicyLabel(resource.settlement_policy, t)}
                    </Badge>
                  ) : null}
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-1">
                {onInspect ? (
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => onInspect(resource)}
                    aria-label={t('ucp.analytics.openDetails', 'View analytics and domain')}
                  >
                    <BarChart3 className="size-3.5" aria-hidden />
                  </Button>
                ) : null}
                {onEdit ? (
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => onEdit(resource)}
                    aria-label={t('ucp.list.editResource', 'Edit resource')}
                  >
                    <Pencil className="size-3.5" aria-hidden />
                  </Button>
                ) : null}
                {onUnpublish ? (
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => void onUnpublish(resource)}
                    aria-label={t('ucp.list.unpublishResource', 'Unpublish resource')}
                  >
                    <Trash2 className="size-3.5 text-destructive" aria-hidden />
                  </Button>
                ) : null}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  if (onOpenAddress) {
                    onOpenAddress(knotportUri)
                  } else {
                    copyValue(knotportKey, knotportUri)
                  }
                }}
                className="inline-flex max-w-full items-center gap-1 rounded-md border border-border bg-muted/40 px-2 py-0.5 font-mono text-2xs text-foreground transition-colors hover:bg-accent"
              >
                <SmartTruncate mode="url" text={knotportUri} />
                {copiedId === knotportKey ? (
                  <Check className="size-3 shrink-0" aria-hidden />
                ) : (
                  <Copy
                    className="size-3 shrink-0 text-muted-foreground"
                    aria-hidden
                    onClick={(e) => {
                      e.stopPropagation()
                      copyValue(knotportKey, knotportUri)
                    }}
                  />
                )}
              </button>

              {httpsUrl ? (
                <button
                  type="button"
                  onClick={() => copyValue(httpsKey, httpsUrl)}
                  className="inline-flex max-w-full items-center gap-1 rounded-md border border-border bg-muted/30 px-2 py-0.5 font-mono text-2xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                >
                  <SmartTruncate mode="url" text={httpsUrl} />
                  {copiedId === httpsKey ? (
                    <Check className="size-3 shrink-0" aria-hidden />
                  ) : (
                    <Copy className="size-3 shrink-0" aria-hidden />
                  )}
                </button>
              ) : null}
            </div>
          </div>
        )
      })}
    </div>
  )
}
