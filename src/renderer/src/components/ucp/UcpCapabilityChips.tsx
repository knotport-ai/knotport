// Monochrome chips for what a Network resource offers: its UCP capabilities and, when it takes
// orders over UCP, a `UCP` interface chip. A chip with `onSelect` filters Discover by that capability.
import { Badge } from '@/components/ui/badge'
import { useTranslate } from '@/i18n/use-translate'
import { formatCapabilityLabel } from './ucp-format'

const DEFAULT_LIMIT = 3

export function UcpCapabilityChips({
  capabilities,
  offersUcp,
  limit = DEFAULT_LIMIT,
  activeCapability,
  onSelect
}: {
  capabilities: readonly string[]
  offersUcp: boolean
  limit?: number
  activeCapability?: string | null
  onSelect?: (capability: string) => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const unique = [...new Set(capabilities.map((capability) => capability.trim()).filter(Boolean))]
  if (unique.length === 0 && !offersUcp) {
    return null
  }
  const shown = unique.slice(0, limit)
  const hidden = unique.length - shown.length
  return (
    <>
      {offersUcp ? (
        <Badge
          variant="compactOutline"
          data-discover-interface="ucp"
          title={t('ucp.capabilities.ucpTitle', 'Takes orders over UCP')}
        >
          UCP
        </Badge>
      ) : null}
      {shown.map((capability) =>
        onSelect ? (
          <Badge
            key={capability}
            asChild
            variant="compactOutline"
            data-ucp-capability={capability}
            data-active={activeCapability === capability ? 'true' : undefined}
          >
            <button
              type="button"
              title={t('ucp.capabilities.filterBy', 'Show resources with {{capability}}', {
                capability
              })}
              aria-pressed={activeCapability === capability}
              onClick={() => onSelect(capability)}
              className="cursor-pointer data-[active=true]:bg-foreground/10 data-[active=true]:text-foreground"
            >
              {formatCapabilityLabel(capability)}
            </button>
          </Badge>
        ) : (
          <Badge
            key={capability}
            variant="compactMuted"
            data-ucp-capability={capability}
            title={capability}
          >
            {formatCapabilityLabel(capability)}
          </Badge>
        )
      )}
      {hidden > 0 ? (
        <Badge variant="compactMuted">
          <span className="tabular-nums">+{hidden}</span>
        </Badge>
      ) : null}
    </>
  )
}
