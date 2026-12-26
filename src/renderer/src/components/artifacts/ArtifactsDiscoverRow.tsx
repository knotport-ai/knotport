import { Check, CheckCircle2, Copy, ExternalLink, Globe } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { RAIL_PAGE_GUTTER_X } from '@/components/rail-page/RailPage'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { dispatchUcpDeepLink } from '@/lib/ucp-deep-link'
import {
  resolvePublishTaxonomy,
  type ServiceDeliveryInterface
} from '../../../../shared/ucp/publish-taxonomy'
import { isArtifactDiscoveryItem } from '../../../../shared/network/artifact-discovery-facts'
import type { DiscoveryItem } from '../../../../shared/ucp/ucp-wire'
import { getDeliveryInterfaceLabel, getPublishSubtypeShortLabel } from '../ucp/ucp-format'
import { UcpCapabilityChips } from '../ucp/UcpCapabilityChips'
import { openArtifactInBrowser } from './artifact-link-actions'
import { ArtifactsDiscoverMachineCard } from './ArtifactsDiscoverMachineCard'

const CARD_INTERFACE_CHIPS: readonly ServiceDeliveryInterface[] = ['skill', 'mcp', 'web']

function formatPublisherHandle(item: DiscoveryItem): string | null {
  const display = item.owner_display_name?.trim()
  if (display) {
    return display.startsWith('@') ? display : `@${display}`
  }
  const match = item.canonical_uri.match(/^knotport:\/\/(?:u\/)?([^/]+)\//)
  return match?.[1] ? `@${match[1]}` : null
}

/** Whether a listing takes orders over UCP: its declared interface, or a UCP capability. */
export function discoveryOffersUcp(item: DiscoveryItem): boolean {
  const taxonomy = resolvePublishTaxonomy(item)
  return (
    taxonomy.deliveryInterfaces.includes('ucp') ||
    (item.capabilities ?? []).some((capability) => capability.startsWith('dev.ucp.'))
  )
}

type DiscoverRowProps = {
  item: DiscoveryItem
  copied: boolean
  onCopy: (id: string, uri: string) => void
  activeCapability?: string | null
  onSelectCapability?: (capability: string) => void
}

/** A versioned artifact gets the machine-first card; a page, store or booking keeps its listing row. */
export function ArtifactsDiscoverRow(props: DiscoverRowProps): React.JSX.Element {
  return isArtifactDiscoveryItem(props.item) ? (
    <ArtifactsDiscoverMachineCard {...props} offersUcp={discoveryOffersUcp(props.item)} />
  ) : (
    <ListingDiscoverRow {...props} />
  )
}

function ListingDiscoverRow({
  item,
  copied,
  onCopy,
  activeCapability,
  onSelectCapability
}: DiscoverRowProps): React.JSX.Element {
  const t = useTranslate()
  const handle = formatPublisherHandle(item)
  const taxonomy = resolvePublishTaxonomy(item)
  const visibleInterfaces =
    taxonomy.category === 'service'
      ? taxonomy.deliveryInterfaces.filter((iface) => CARD_INTERFACE_CHIPS.includes(iface))
      : []

  return (
    <div
      data-discover-resource-id={item.resource_id}
      data-discover-category={taxonomy.category}
      data-discover-subtype={taxonomy.subtype}
      className={cn(
        'flex items-start justify-between gap-3 py-2.5 transition-colors hover:bg-accent/40',
        RAIL_PAGE_GUTTER_X
      )}
    >
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <Globe className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          <span className="truncate text-[13px] font-medium text-foreground">{item.title}</span>
          {handle ? (
            <span className="text-2xs font-medium text-muted-foreground">{handle}</span>
          ) : null}
          <Badge variant="compactMuted">{getPublishSubtypeShortLabel(taxonomy.subtype, t)}</Badge>
          {visibleInterfaces.map((iface) => (
            <Badge key={iface} variant="compactOutline" data-discover-interface={iface}>
              {getDeliveryInterfaceLabel(iface, t)}
            </Badge>
          ))}
          <UcpCapabilityChips
            capabilities={item.capabilities ?? []}
            offersUcp={discoveryOffersUcp(item)}
            activeCapability={activeCapability ?? null}
            {...(onSelectCapability ? { onSelect: onSelectCapability } : {})}
          />
          {item.host_online ? (
            <Badge variant="compactSubtle">{t('artifacts.discover.onlineBadge', 'Online')}</Badge>
          ) : null}
          {item.custom_domain ? (
            <Badge variant="compactOutline" data-discover-custom-domain={item.custom_domain}>
              <span className="inline-flex items-center gap-1 font-mono">
                {item.custom_domain_status === 'verified' ? (
                  <CheckCircle2 className="size-3 shrink-0" aria-hidden />
                ) : null}
                <span>{item.custom_domain}</span>
              </span>
            </Badge>
          ) : null}
        </div>
        {item.summary ? (
          <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">{item.summary}</p>
        ) : null}
        <div className="mt-1 truncate font-mono text-2xs text-muted-foreground">
          {item.canonical_uri}
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-1">
        <Button
          type="button"
          variant="ghost"
          size="xs"
          onClick={() => onCopy(item.resource_id, item.canonical_uri)}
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
          variant="secondary-pill"
          size="xs"
          onClick={() => {
            const result = dispatchUcpDeepLink(item.canonical_uri)
            if (!result.ok && item.https_url) {
              openArtifactInBrowser(item.https_url)
            }
          }}
        >
          <ExternalLink className="size-3" aria-hidden />
          {t('artifacts.discover.inspect', 'Inspect')}
        </Button>
      </div>
    </div>
  )
}
