// A Discover card for a versioned artifact. It leads with what a machine needs (kind, id, version,
// digest, transports, risk and I/O) and keeps the publisher's title and summary second. Negotiate
// opens the typed terms form for the published version; the Bot can still negotiate from there.
import { useState } from 'react'
import {
  Binary,
  Blocks,
  Braces,
  Check,
  Copy,
  Cpu,
  Database,
  FileText,
  Handshake,
  Package,
  Plug,
  type LucideIcon
} from 'lucide-react'
import { CopilotBotIcon } from '@/components/icons/CopilotBotIcon'
import { KnotportSkillsIcon } from '@/components/icons/KnotportSkillsIcon'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { PropertyBlock, PropertyBlockItem } from '@/components/ui/property-block'
import { RAIL_PAGE_GUTTER_X } from '@/components/rail-page/RailPage'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { dispatchUcpDeepLink } from '@/lib/ucp-deep-link'
import type { ArtifactKind } from '../../../../shared/network/artifact-envelope'
import {
  artifactDiscoveryBriefLine,
  readArtifactDiscoveryFacts,
  type ArtifactDiscoveryFacts
} from '../../../../shared/network/artifact-discovery-facts'
import type { DiscoveryItem } from '../../../../shared/ucp/ucp-wire'
import { useArtifactLensWords } from '../ucp/artifact-lens/use-artifact-lens-words'
import { NegotiateTermsDialog } from '../ucp/grants/NegotiateTermsDialog'
import { startBotWithNetworkResource } from '../ucp/ucp-bot-handoff'
import { UcpCapabilityChips } from '../ucp/UcpCapabilityChips'
import { openArtifactInBrowser } from './artifact-link-actions'
import { useTransportLabel } from './ArtifactsDiscoverMachineFilters'

const KIND_GLYPHS: Record<ArtifactKind, LucideIcon | typeof KnotportSkillsIcon> = {
  wasm: Cpu,
  binary: Binary,
  bundle: Package,
  skill: KnotportSkillsIcon,
  dataset: Database,
  schema: Braces,
  mcp: Plug,
  document: FileText
}

type RiskFact = { key: string; label: string; value: string }

function RiskLine({ facts }: { facts: ArtifactDiscoveryFacts }): React.JSX.Element | null {
  const words = useArtifactLensWords()
  const access = { network: words.network, files: words.files, sideEffects: words.sideEffects }
  const items = [
    facts.declared.length > 0
      ? {
          key: 'declared',
          label: words.declared,
          value: facts.declared.map((key) => access[key]).join(', ')
        }
      : null,
    facts.sandboxed ? { key: 'sandbox', label: words.sandbox, value: words.required } : null,
    facts.inputSchema ? { key: 'input', label: words.input, value: facts.inputSchema } : null,
    facts.outputSchema ? { key: 'output', label: words.output, value: facts.outputSchema } : null
  ].filter((item): item is RiskFact => item !== null)
  if (!facts.tier && items.length === 0) {
    return null
  }
  return (
    <div data-discover-risk-line={facts.tier ?? ''} className="mt-1.5 flex flex-col gap-1.5">
      {facts.tier ? (
        <div className="font-mono text-2xs text-muted-foreground tabular-nums">
          {`${facts.tier} · ${words.tier[facts.tier]}`}
        </div>
      ) : null}
      {items.length > 0 ? (
        <PropertyBlock columns={4} density="compact">
          {items.map((item) => (
            <PropertyBlockItem
              key={item.key}
              label={item.label}
              data-discover-risk-fact={item.key}
              size="xs"
              tone="muted"
              mono
            >
              {item.value}
            </PropertyBlockItem>
          ))}
        </PropertyBlock>
      ) : null}
    </div>
  )
}

export function ArtifactsDiscoverMachineCard({
  item,
  copied,
  onCopy,
  activeCapability,
  onSelectCapability,
  offersUcp
}: {
  item: DiscoveryItem
  copied: boolean
  onCopy: (id: string, uri: string) => void
  activeCapability?: string | null
  onSelectCapability?: (capability: string) => void
  offersUcp: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const words = useArtifactLensWords()
  const transportLabel = useTransportLabel()
  const facts = readArtifactDiscoveryFacts(item)
  const Glyph = facts.kinds[0] ? KIND_GLYPHS[facts.kinds[0]] : Blocks
  const [negotiating, setNegotiating] = useState(false)
  const brief = (intent: 'help' | 'negotiate'): void => {
    void startBotWithNetworkResource({
      title: item.title,
      uri: item.canonical_uri,
      httpsUrl: item.https_url,
      summary: item.summary,
      capabilities: item.capabilities ?? [],
      ownerName: item.owner_display_name || null,
      artifact: artifactDiscoveryBriefLine(facts),
      intent
    })
  }

  return (
    <div
      data-discover-resource-id={item.resource_id}
      data-discover-artifact={facts.identifier}
      // The whole row opens Inspect through the Inspect button's stretched hit area; the other
      // controls sit above it, so Copy, Ask my Bot, Negotiate and the chips keep their own clicks.
      className={cn(
        'relative flex items-start justify-between gap-3 py-2.5 transition-colors hover:bg-accent/40',
        RAIL_PAGE_GUTTER_X
      )}
    >
      <div className="flex size-7 shrink-0 items-center justify-center rounded-md bg-surface-inner text-muted-foreground">
        <Glyph className="size-3.5" aria-hidden />
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-baseline gap-1.5 tabular-nums">
          <span className="truncate font-mono text-[13px] font-medium text-foreground">
            {facts.identifier}
          </span>
          {facts.version ? (
            <span className="shrink-0 font-mono text-2xs text-muted-foreground">
              @{facts.version}
            </span>
          ) : null}
          {facts.digest ? (
            <span
              data-discover-digest=""
              className="shrink-0 font-mono text-2xs text-muted-foreground"
            >
              {facts.digest}
            </span>
          ) : null}
        </div>
        {item.title && item.title !== facts.identifier ? (
          <div className="truncate text-xs text-muted-foreground">
            {item.title}
            {item.owner_display_name ? ` · @${item.owner_display_name.replace(/^@/, '')}` : ''}
          </div>
        ) : null}
        <div className="relative z-10 mt-1 flex w-fit max-w-full flex-wrap items-center gap-1">
          {facts.kinds.map((kind) => (
            <Badge key={kind} variant="compactMuted" data-discover-kind={kind}>
              {words.kinds[kind]}
            </Badge>
          ))}
          {facts.transports.map((transport) => (
            <Badge key={transport} variant="compactOutline" data-discover-transport={transport}>
              {transportLabel(transport)}
            </Badge>
          ))}
          <UcpCapabilityChips
            capabilities={item.capabilities ?? []}
            offersUcp={offersUcp}
            activeCapability={activeCapability ?? null}
            {...(onSelectCapability ? { onSelect: onSelectCapability } : {})}
          />
          {item.host_online ? (
            <Badge variant="compactSubtle">{t('artifacts.discover.onlineBadge', 'Online')}</Badge>
          ) : null}
        </div>
        <RiskLine facts={facts} />
      </div>

      <div className="flex shrink-0 items-center gap-1">
        <Button
          type="button"
          variant="ghost"
          size="xs"
          className="relative z-10"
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
          variant="ghost"
          size="xs"
          className="relative z-10"
          onClick={() => brief('help')}
        >
          <CopilotBotIcon className="size-3" aria-hidden />
          {t('artifacts.discover.askMyBot', 'Ask my Bot')}
        </Button>
        <Button
          type="button"
          variant="secondary-pill"
          size="xs"
          className="after:absolute after:inset-0"
          onClick={() => {
            const result = dispatchUcpDeepLink(item.canonical_uri)
            if (!result.ok && item.https_url) {
              openArtifactInBrowser(item.https_url)
            }
          }}
        >
          {t('artifacts.discover.inspect', 'Inspect')}
        </Button>
        {offersUcp || facts.version ? (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className="relative z-10"
            data-discover-negotiate=""
            onClick={() => (facts.version ? setNegotiating(true) : brief('negotiate'))}
          >
            <Handshake className="size-3" aria-hidden />
            {t('artifacts.discover.negotiate', 'Negotiate')}
          </Button>
        ) : null}
      </div>
      {negotiating ? (
        <NegotiateTermsDialog
          open={negotiating}
          onOpenChange={setNegotiating}
          target={{
            resourceId: item.resource_id,
            title: item.title,
            identifier: facts.identifier,
            versionLabel: facts.version
          }}
          onAskBot={() => brief('negotiate')}
        />
      ) : null}
    </div>
  )
}
