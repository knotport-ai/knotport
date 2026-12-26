// The machine filters on Discover: what an artifact is, how it is reached and how much it may do.
// Each one is sent to the Knotport Network search; "any" sends nothing.
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useTranslate } from '@/i18n/use-translate'
import {
  ARTIFACT_KINDS,
  ARTIFACT_RISK_TIERS,
  ARTIFACT_TRANSPORTS,
  type ArtifactKind,
  type ArtifactRiskTier,
  type ArtifactTransport
} from '../../../../shared/network/artifact-envelope'
import { useArtifactLensWords } from '../ucp/artifact-lens/use-artifact-lens-words'

export type DiscoverMachineFilterState = {
  artifactKind: ArtifactKind | null
  transport: ArtifactTransport | null
  maxRisk: ArtifactRiskTier | null
}

const ANY = 'any'

/** A transport's short name; only "download" is a word, the rest are protocol names. */
export function useTransportLabel(): (transport: string) => string {
  const t = useTranslate()
  return (transport) =>
    transport === 'download'
      ? t('artifacts.discover.transportDownload', 'Download')
      : transport === 'stdio'
        ? 'stdio'
        : transport.toUpperCase()
}

function MachineSelect<T extends string>({
  label,
  anyLabel,
  value,
  options,
  optionLabel,
  onChange,
  dataKey
}: {
  label: string
  anyLabel: string
  value: T | null
  options: readonly T[]
  optionLabel: (option: T) => string
  onChange: (next: T | null) => void
  dataKey: string
}): React.JSX.Element {
  return (
    <Select
      value={value ?? ANY}
      onValueChange={(next) => onChange(options.find((option) => option === next) ?? null)}
    >
      <SelectTrigger size="xs" aria-label={label} data-discover-machine-filter={dataKey}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ANY}>{anyLabel}</SelectItem>
        {options.map((option) => (
          <SelectItem key={option} value={option}>
            {optionLabel(option)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

export function ArtifactsDiscoverMachineFilters({
  filters,
  onChange
}: {
  filters: DiscoverMachineFilterState
  onChange: (patch: Partial<DiscoverMachineFilterState>) => void
}): React.JSX.Element {
  const t = useTranslate()
  const words = useArtifactLensWords()
  const transportLabel = useTransportLabel()
  return (
    <div
      className="flex flex-wrap items-center gap-1.5"
      role="group"
      aria-label={t('artifacts.discover.machineFilters', 'Artifact filters')}
      data-discover-machine-filters=""
    >
      <MachineSelect
        dataKey="kind"
        label={t('artifacts.discover.kindLabel', 'Kind')}
        anyLabel={t('artifacts.discover.anyKind', 'Any kind')}
        value={filters.artifactKind}
        options={ARTIFACT_KINDS}
        optionLabel={(kind) => words.kinds[kind]}
        onChange={(artifactKind) => onChange({ artifactKind })}
      />
      <MachineSelect
        dataKey="transport"
        label={t('artifacts.discover.transportLabel', 'Transport')}
        anyLabel={t('artifacts.discover.anyTransport', 'Any transport')}
        value={filters.transport}
        options={ARTIFACT_TRANSPORTS}
        optionLabel={transportLabel}
        onChange={(transport) => onChange({ transport })}
      />
      <MachineSelect
        dataKey="max-risk"
        label={t('artifacts.discover.maxRiskLabel', 'Highest risk')}
        anyLabel={t('artifacts.discover.anyRisk', 'Any risk')}
        value={filters.maxRisk}
        options={ARTIFACT_RISK_TIERS}
        optionLabel={(tier) => t('artifacts.discover.upToTier', 'Up to {{tier}}', { tier })}
        onChange={(maxRisk) => onChange({ maxRisk })}
      />
    </div>
  )
}
