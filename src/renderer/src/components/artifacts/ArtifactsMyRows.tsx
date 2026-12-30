import {
  BarChart3,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Eye,
  Globe,
  Link2,
  Pencil,
  Trash2
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { SmartTruncate } from '@/components/ui/smart-truncate'
import { RAIL_PAGE_GUTTER_X } from '@/components/rail-page/RailPage'
import { getIntlLocale } from '@/i18n/i18n'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { dispatchUcpDeepLink } from '@/lib/ucp-deep-link'
import {
  resolvePublishTaxonomy,
  type ServiceDeliveryInterface
} from '../../../../shared/ucp/publish-taxonomy'
import { resolvePublishedResourceAddresses } from '../../../../shared/ucp/ucp-resource-defaults'
import type { NetworkResource } from '../../../../shared/ucp/ucp-wire'
import {
  getDeliveryInterfaceLabel,
  getPublishSubtypeShortLabel,
  getVisibilityLabel
} from '../ucp/ucp-format'
import { openArtifactInBrowser } from './artifact-link-actions'
import { getExternalProviderLabel, type ExternalArtifactLink } from './external-artifact-links'

export function formatShortDate(iso: string | null | undefined): string | null {
  if (!iso) {
    return null
  }
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) {
    return null
  }
  try {
    return new Intl.DateTimeFormat(getIntlLocale(), {
      month: 'short',
      day: 'numeric'
    }).format(new Date(ms))
  } catch {
    return null
  }
}

const CARD_INTERFACE_CHIPS: readonly ServiceDeliveryInterface[] = ['skill', 'mcp', 'web']

export function ArtifactsNetworkResourceRow({
  resource,
  signedIn,
  busy,
  copied,
  onInspect,
  onCopy,
  onEdit,
  onUnpublish
}: {
  resource: NetworkResource
  signedIn: boolean
  busy: boolean
  copied: boolean
  onInspect?: (resource: NetworkResource) => void
  onCopy: (uri: string) => void
  onEdit: (resource: NetworkResource) => void
  onUnpublish: (resource: NetworkResource) => void
}): React.JSX.Element {
  const t = useTranslate()
  // Only an address the server or the owner's handle can vouch for; never a guessed one.
  const uri = resolvePublishedResourceAddresses(resource).canonicalUri
  const dateLabel = formatShortDate(
    resource.updated_at ?? resource.published_at ?? resource.created_at
  )
  const viewCount = typeof resource.view_count === 'number' ? resource.view_count : null
  const taxonomy = resolvePublishTaxonomy(resource)
  const visibleInterfaces =
    taxonomy.category === 'service'
      ? taxonomy.deliveryInterfaces.filter((iface) => CARD_INTERFACE_CHIPS.includes(iface))
      : []

  return (
    <div
      data-artifact-row-kind="resource"
      data-resource-category={taxonomy.category}
      data-resource-subtype={taxonomy.subtype}
      className={cn(
        'flex items-start justify-between gap-3 py-2.5 transition-colors hover:bg-accent/40',
        RAIL_PAGE_GUTTER_X
      )}
    >
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <Globe className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          {onInspect ? (
            <button
              type="button"
              data-artifact-inspect-resource={resource.resource_id}
              onClick={() => onInspect(resource)}
              className="truncate text-left text-[13px] font-medium text-foreground hover:underline"
            >
              {resource.title}
            </button>
          ) : (
            <span className="truncate text-[13px] font-medium text-foreground">
              {resource.title}
            </span>
          )}
          <Badge variant="compactMuted">{getPublishSubtypeShortLabel(taxonomy.subtype, t)}</Badge>
          {visibleInterfaces.map((iface) => (
            <Badge key={iface} variant="compactOutline" data-resource-interface={iface}>
              {getDeliveryInterfaceLabel(iface, t)}
            </Badge>
          ))}
          <Badge variant="compactOutline">{getVisibilityLabel(resource.visibility_tier, t)}</Badge>
          {resource.custom_domain ? (
            <Badge variant="compactSubtle" data-custom-domain-pill={resource.custom_domain}>
              <span className="inline-flex items-center gap-1 font-mono">
                {resource.custom_domain_status === 'verified' ? (
                  <CheckCircle2 className="size-3 shrink-0" aria-hidden />
                ) : null}
                <span>{resource.custom_domain}</span>
              </span>
            </Badge>
          ) : null}
          {!signedIn ? (
            <Badge variant="compactSubtle">{t('artifacts.network.lanNodeBadge', 'LAN node')}</Badge>
          ) : null}
        </div>
        {resource.summary ? (
          <p className="mt-0.5 line-clamp-1 text-xs text-muted-foreground">{resource.summary}</p>
        ) : null}
        <div className="mt-1 flex flex-wrap items-center gap-2 text-2xs text-muted-foreground">
          <span className="truncate font-mono">
            {uri ?? t('artifacts.network.noAddressYet', 'No address yet')}
          </span>
          {viewCount !== null ? (
            <span
              data-resource-view-count={resource.resource_id}
              className="inline-flex shrink-0 items-center gap-1 tabular-nums"
            >
              <Eye className="size-3" aria-hidden />
              {t('ucp.analytics.viewsCount', '{{count}} views', { count: viewCount })}
            </span>
          ) : null}
          {dateLabel ? <span className="shrink-0">{dateLabel}</span> : null}
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-1">
        {onInspect ? (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={() => onInspect(resource)}
            aria-label={t('ucp.analytics.openDetails', 'View analytics and domain')}
          >
            <BarChart3 className="size-3.5" aria-hidden />
          </Button>
        ) : null}
        <Button
          type="button"
          variant="ghost"
          size="xs"
          disabled={!uri}
          onClick={() => uri && onCopy(uri)}
          aria-label={t('artifacts.network.copyUri', 'Copy address')}
        >
          {copied ? (
            <Check className="size-3.5" aria-hidden />
          ) : (
            <Copy className="size-3.5" aria-hidden />
          )}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          onClick={() => {
            if (resource.https_url) {
              openArtifactInBrowser(resource.https_url)
            } else if (uri) {
              dispatchUcpDeepLink(uri)
            }
          }}
          aria-label={t('artifacts.network.openResource', 'Open resource')}
        >
          <ExternalLink className="size-3.5" aria-hidden />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          disabled={busy}
          onClick={() => onEdit(resource)}
          aria-label={t('artifacts.network.editResource', 'Edit resource')}
        >
          <Pencil className="size-3.5" aria-hidden />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          disabled={busy}
          onClick={() => onUnpublish(resource)}
          aria-label={t('artifacts.network.unpublishResource', 'Unpublish resource')}
        >
          <Trash2 className="size-3.5 text-destructive" aria-hidden />
        </Button>
      </div>
    </div>
  )
}

export function ArtifactsExternalLinkRow({
  link,
  copied,
  onCopy,
  onRemove
}: {
  link: ExternalArtifactLink
  copied: boolean
  onCopy: (url: string) => void
  onRemove: (id: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const dateLabel = formatShortDate(link.createdAt)

  return (
    <div
      data-artifact-row-kind="external"
      data-artifact-provider={link.provider}
      className={cn(
        'flex items-start justify-between gap-3 py-2.5 transition-colors hover:bg-accent/40',
        RAIL_PAGE_GUTTER_X
      )}
    >
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <Link2 className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          <span className="truncate text-[13px] font-medium text-foreground">{link.title}</span>
          <Badge variant="compactOutline">{getExternalProviderLabel(link.provider)}</Badge>
          {link.publishedResourceId ? (
            <Badge variant="compactSubtle">
              {t('artifacts.network.publishedBadge', 'Knotport Network')}
            </Badge>
          ) : null}
        </div>
        {link.summary ? (
          <p className="mt-0.5 line-clamp-1 text-xs text-muted-foreground">{link.summary}</p>
        ) : null}
        <div className="mt-1 flex flex-wrap items-center gap-2 text-2xs text-muted-foreground">
          <SmartTruncate mode="url" text={link.url} className="font-mono" />
          {dateLabel ? <span className="shrink-0">{dateLabel}</span> : null}
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-1">
        <Button
          type="button"
          variant="ghost"
          size="xs"
          onClick={() => onCopy(link.url)}
          aria-label={t('artifacts.network.copyLink', 'Copy link')}
        >
          {copied ? (
            <Check className="size-3.5" aria-hidden />
          ) : (
            <Copy className="size-3.5" aria-hidden />
          )}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          onClick={() => openArtifactInBrowser(link.url)}
          aria-label={t('artifacts.network.openLink', 'Open link')}
        >
          <ExternalLink className="size-3.5" aria-hidden />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          onClick={() => onRemove(link.id)}
          aria-label={t('artifacts.network.removeLink', 'Remove link')}
        >
          <Trash2 className="size-3.5 text-destructive" aria-hidden />
        </Button>
      </div>
    </div>
  )
}
