// The Inspector's Overview: the listing's summary and labels, its addresses, the Human Inspection
// Lens of the current version when it is an artifact, and a short catalog preview for a store.
import { useState } from 'react'
import { Check, Copy, Package } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { PropertyBlock, PropertyBlockItem } from '@/components/ui/property-block'
import { StatusBadge } from '@/components/ui/status-badge'
import { useTranslate } from '@/i18n/use-translate'
import type { ArtifactEnvelope } from '../../../../../shared/network/artifact-envelope'
import { resolvePublishTaxonomy } from '../../../../../shared/ucp/publish-taxonomy'
import type { ResolvedResource, StoreProductPublic } from '../../../../../shared/ucp/ucp-wire'
import { ArtifactLensView } from '../artifact-lens/ArtifactLensView'
import {
  formatMinorCurrency,
  getDeliveryInterfaceLabel,
  getPublishCategoryLabel,
  getPublishSubtypeLabel,
  getSettlementPolicyLabel,
  getVisibilityLabel
} from '../ucp-format'
import { UcpCapabilityChips } from '../UcpCapabilityChips'

type CopyKey = 'knotport' | 'https'

function AddressRow({
  value,
  label,
  copied,
  onCopy,
  primary = false
}: {
  value: string
  label: string
  copied: boolean
  onCopy: () => void
  primary?: boolean
}): React.JSX.Element {
  return (
    <div className="flex items-center justify-between gap-2">
      <span
        className={
          primary
            ? 'truncate font-mono text-xs text-foreground'
            : 'truncate font-mono text-2xs text-muted-foreground'
        }
      >
        {value}
      </span>
      <Button type="button" size="xs" variant="ghost" onClick={onCopy} aria-label={label}>
        {copied ? (
          <Check className="size-3.5" aria-hidden />
        ) : (
          <Copy className="size-3.5" aria-hidden />
        )}
      </Button>
    </div>
  )
}

function CatalogPreview({
  products
}: {
  products: readonly StoreProductPublic[]
}): React.JSX.Element | null {
  const t = useTranslate()
  if (products.length === 0) {
    return null
  }
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
        <Package className="size-3.5" aria-hidden />
        <span>{t('ucp.inspector.catalogPreview', 'Catalog items')}</span>
      </div>
      <div className="divide-y divide-border rounded-lg bg-surface-inner">
        {products.slice(0, 5).map((product) => {
          const firstVariant = product.variants[0]
          return (
            <div
              key={product.product_id}
              className="flex items-center justify-between gap-3 px-3 py-2 text-sm"
            >
              <div className="min-w-0">
                <div className="truncate font-medium text-foreground">{product.title}</div>
                {firstVariant ? (
                  <div className="text-xs text-muted-foreground tabular-nums">
                    {firstVariant.in_stock
                      ? t('ucp.inspector.inStockCount', '{{count}} in stock', {
                          count: firstVariant.stock_available
                        })
                      : t('ucp.inspector.outOfStock', 'Out of stock')}
                  </div>
                ) : null}
              </div>
              {firstVariant ? (
                <span className="shrink-0 font-mono text-xs font-medium text-foreground tabular-nums">
                  {formatMinorCurrency(firstVariant.price_minor, firstVariant.currency)}
                </span>
              ) : null}
            </div>
          )
        })}
      </div>
    </div>
  )
}

export function InspectorOverviewSection({
  resolved,
  envelope,
  digest
}: {
  resolved: ResolvedResource
  envelope: ArtifactEnvelope | null
  digest: string | null
}): React.JSX.Element {
  const t = useTranslate()
  const resource = resolved.resource
  const taxonomy = resolvePublishTaxonomy(resource)
  const [copiedKey, setCopiedKey] = useState<CopyKey | null>(null)
  const settlement = taxonomy.supportsSettlement
    ? getSettlementPolicyLabel(resource.settlement_policy, t)
    : null

  const copyAddress = async (kind: CopyKey, value: string): Promise<void> => {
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

  return (
    <div className="flex flex-col gap-3.5" data-inspector-section="overview">
      {resource.summary && !envelope ? (
        <p className="text-xs leading-relaxed text-muted-foreground">{resource.summary}</p>
      ) : null}

      <div className="flex flex-wrap items-center gap-1.5">
        <Badge
          variant="secondary"
          data-inspector-taxonomy={`${taxonomy.category}:${taxonomy.subtype}`}
        >
          {`${getPublishCategoryLabel(taxonomy.category, t)} · ${getPublishSubtypeLabel(taxonomy.subtype, t)}`}
        </Badge>
        {taxonomy.category === 'service'
          ? taxonomy.deliveryInterfaces.map((iface) => (
              <Badge key={iface} variant="outline" data-inspector-interface={iface}>
                {getDeliveryInterfaceLabel(iface, t)}
              </Badge>
            ))
          : null}
        <UcpCapabilityChips
          capabilities={resource.capabilities ?? []}
          offersUcp={
            !taxonomy.deliveryInterfaces.includes('ucp') &&
            (resource.capabilities ?? []).some((c) => c.startsWith('dev.ucp.'))
          }
          limit={8}
        />
        <StatusBadge tone={resolved.host_online ? 'success' : 'neutral'}>
          {resolved.host_online
            ? t('ucp.inspector.online', 'Host online')
            : t('ucp.inspector.offline', 'Host offline')}
        </StatusBadge>
      </div>

      <PropertyBlock columns={3} data-inspector-facts="">
        <PropertyBlockItem label={t('ucp.lens.visibility', 'Visibility')}>
          {getVisibilityLabel(resource.visibility_tier, t)}
        </PropertyBlockItem>
        {settlement ? (
          <PropertyBlockItem label={t('ucp.lens.terms', 'Terms')}>{settlement}</PropertyBlockItem>
        ) : null}
      </PropertyBlock>

      {envelope ? (
        <ArtifactLensView
          envelope={envelope}
          digest={digest}
          visibility={getVisibilityLabel(resource.visibility_tier, t)}
          terms={settlement}
        />
      ) : null}

      {resolved.canonical_uri ? (
        <div className="flex flex-col gap-1.5 rounded-lg bg-surface-inner p-2.5">
          <AddressRow
            primary
            value={resolved.canonical_uri}
            label={t('ucp.common.copyKnotportUri', 'Copy knotport address')}
            copied={copiedKey === 'knotport'}
            onCopy={() => void copyAddress('knotport', resolved.canonical_uri)}
          />
          <AddressRow
            value={resolved.https_url}
            label={t('ucp.common.copyHttpsUrl', 'Copy HTTPS address')}
            copied={copiedKey === 'https'}
            onCopy={() => void copyAddress('https', resolved.https_url)}
          />
        </div>
      ) : (
        <p className="text-xs text-muted-foreground" data-inspector-no-address="">
          {t(
            'ucp.inspector.noAddress',
            'This resource has no address yet. Refresh after publishing finishes.'
          )}
        </p>
      )}

      <CatalogPreview products={resolved.catalog_edge_cache?.products ?? []} />
    </div>
  )
}
