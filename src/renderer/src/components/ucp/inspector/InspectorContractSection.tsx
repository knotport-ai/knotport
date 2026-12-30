// The Inspector's Contract: what a machine can call. Capabilities and their operations with schema
// hashes, the transports they are bound to, the files the version holds, and the canonical JSON
// the manifest digest covers. A listing without a manifest shows its UCP profile instead.
import { useMemo, useState } from 'react'
import { Check, ChevronDown, Copy } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { SmartTruncate } from '@/components/ui/smart-truncate'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import {
  canonicalJson,
  machineArtifactEnvelope
} from '../../../../../shared/network/artifact-canonical-json'
import {
  shortArtifactDigest,
  type ArtifactEnvelope
} from '../../../../../shared/network/artifact-envelope'
import { formatArtifactBytes } from '../../../../../shared/network/artifact-lens-facts'
import type { ResolvedResource } from '../../../../../shared/ucp/ucp-wire'
import { useTransportLabel } from '../../artifacts/ArtifactsDiscoverMachineFilters'
import { UcpCapabilityChips } from '../UcpCapabilityChips'

const HEADING = 'text-xs font-medium text-muted-foreground'
const CARD = 'rounded-lg bg-surface-inner px-3 py-2'

function Hash({ value }: { value: string | undefined }): React.JSX.Element | null {
  return value ? (
    <span className="font-mono text-2xs text-muted-foreground tabular-nums">
      {shortArtifactDigest(value)}
    </span>
  ) : null
}

function RawManifest({ envelope }: { envelope: ArtifactEnvelope }): React.JSX.Element {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const [copied, setCopied] = useState(false)
  const canonical = useMemo(() => canonicalJson(machineArtifactEnvelope(envelope)), [envelope])
  // Key order is the canonical order; only whitespace is added for reading.
  const readable = useMemo(() => JSON.stringify(JSON.parse(canonical), null, 2), [canonical])
  const copy = async (): Promise<void> => {
    try {
      const write = window.api?.ui?.writeClipboardText
        ? window.api.ui.writeClipboardText(canonical)
        : navigator.clipboard?.writeText(canonical)
      await Promise.resolve(write)
      setCopied(true)
      setTimeout(() => setCopied(false), 1_500)
    } catch {
      toast.error(t('ucp.inspector.copyManifestFailed', 'Could not copy the manifest'))
    }
  }
  return (
    <div className="flex flex-col gap-1.5" data-inspector-raw-manifest={open ? 'open' : 'closed'}>
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((prev) => !prev)}
          className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ChevronDown className={cn('size-3.5 transition-transform', open ? '' : '-rotate-90')} />
          {t('ucp.inspector.rawManifest', 'Canonical JSON')}
        </button>
        {open ? (
          <Button type="button" variant="ghost" size="xs" onClick={() => void copy()}>
            {copied ? (
              <Check className="size-3" aria-hidden />
            ) : (
              <Copy className="size-3" aria-hidden />
            )}
            {t('ucp.inspector.copyManifest', 'Copy')}
          </Button>
        ) : null}
      </div>
      {open ? (
        <pre className="max-h-64 overflow-auto rounded-lg bg-surface-inner px-3 py-2 font-mono text-2xs leading-relaxed text-foreground scrollbar-sleek">
          {readable}
        </pre>
      ) : null}
    </div>
  )
}

function ArtifactContract({ envelope }: { envelope: ArtifactEnvelope }): React.JSX.Element {
  const t = useTranslate()
  const transportLabel = useTransportLabel()
  const operations = envelope.capabilities.flatMap((capability) =>
    capability.operations.map((operation) => ({ capability, operation }))
  )
  return (
    <>
      <div className="flex flex-col gap-1.5">
        <span className={HEADING}>
          {t('ucp.inspector.operations', 'Operations')}
          <span className="ml-1 tabular-nums">{operations.length}</span>
        </span>
        {operations.length > 0 ? (
          <div className={cn(CARD, 'flex flex-col gap-1')}>
            {operations.slice(0, 40).map(({ capability, operation }) => (
              <div
                key={`${capability.id}/${operation.id}`}
                data-inspector-operation={operation.id}
                className="flex min-w-0 items-center gap-2"
              >
                <span className="truncate font-mono text-xs text-foreground">{operation.id}</span>
                <span className="truncate font-mono text-2xs text-muted-foreground">
                  {capability.version ? `${capability.id}@${capability.version}` : capability.id}
                </span>
                <span className="ml-auto flex shrink-0 items-center gap-2">
                  <Hash value={operation.input_schema_hash} />
                  {operation.input_schema_hash || operation.output_schema_hash ? (
                    <span className="text-2xs text-muted-foreground">→</span>
                  ) : null}
                  <Hash value={operation.output_schema_hash} />
                </span>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">
            {t('ucp.inspector.noOperations', 'This version declares no callable operations.')}
          </p>
        )}
      </div>
      <div className="flex flex-col gap-1.5">
        <span className={HEADING}>{t('ucp.inspector.bindings', 'Transports')}</span>
        <div className="flex flex-wrap items-center gap-1">
          <Badge variant="compactOutline">{transportLabel('download')}</Badge>
          {envelope.bindings.map((binding) => (
            <Badge
              key={`${binding.transport}:${binding.endpoint ?? ''}`}
              variant="compactOutline"
              data-inspector-binding={binding.transport}
            >
              <span className="font-mono">
                {binding.endpoint
                  ? `${transportLabel(binding.transport)} ${binding.endpoint}`
                  : transportLabel(binding.transport)}
              </span>
            </Badge>
          ))}
        </div>
      </div>
      <div className="flex flex-col gap-1.5">
        <span className={HEADING}>
          {t('ucp.inspector.files', 'Files')}
          <span className="ml-1 tabular-nums">{envelope.blobs.length}</span>
        </span>
        <div className={cn(CARD, 'flex flex-col gap-1')}>
          {envelope.blobs.map((blob) => (
            <div key={blob.sha256 + blob.logical_path} className="flex min-w-0 items-center gap-2">
              <SmartTruncate
                mode="path"
                text={blob.logical_path}
                className="font-mono text-xs text-foreground"
              />
              <span className="shrink-0 text-2xs text-muted-foreground">{blob.media_type}</span>
              <span className="ml-auto shrink-0 font-mono text-2xs text-muted-foreground tabular-nums">
                {formatArtifactBytes(blob.byte_length)} · {shortArtifactDigest(blob.sha256)}
              </span>
            </div>
          ))}
        </div>
      </div>
      <RawManifest envelope={envelope} />
    </>
  )
}

export function InspectorContractSection({
  resolved,
  envelope
}: {
  resolved: ResolvedResource
  envelope: ArtifactEnvelope | null
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="flex flex-col gap-3.5" data-inspector-section="contract">
      {envelope ? (
        <ArtifactContract envelope={envelope} />
      ) : (
        <>
          <p className="text-xs leading-relaxed text-muted-foreground">
            {t(
              'ucp.inspector.noManifest',
              'This listing has no artifact manifest. Bots reach it through its UCP profile.'
            )}
          </p>
          {resolved.ucp_profile_url ? (
            <div className={CARD}>
              <SmartTruncate
                mode="url"
                text={resolved.ucp_profile_url}
                className="font-mono text-xs text-foreground"
              />
            </div>
          ) : null}
          <UcpCapabilityChips
            capabilities={resolved.resource.capabilities ?? []}
            offersUcp={false}
            limit={16}
          />
        </>
      )}
    </div>
  )
}
