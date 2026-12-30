import { FileText } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { SmartTruncate } from '@/components/ui/smart-truncate'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import type {
  LocalAgentMarkdownCategory,
  LocalAgentMarkdownSource
} from '../../../../../../shared/knotport-profiles/local-profile-card'
import { formatMarkdownByteSize } from './local-profile-card-sync'

function categoryLabel(category: LocalAgentMarkdownCategory, t: Translate): string {
  switch (category) {
    case 'identity':
      return t('settings.profileCard.categoryIdentity', 'Identity')
    case 'memory':
      return t('settings.profileCard.categoryMemory', 'Memory')
    case 'instructions':
      return t('settings.profileCard.categoryInstructions', 'Instructions')
    case 'workspace':
      return t('settings.profileCard.categoryWorkspace', 'Workspace')
  }
}

export function LocalAgentMarkdownSourcesList({
  sources,
  selectedIds,
  onToggle,
  onSelectAll,
  onClearSelection
}: {
  sources: readonly LocalAgentMarkdownSource[]
  selectedIds: ReadonlySet<string>
  onToggle: (id: string) => void
  onSelectAll: () => void
  onClearSelection: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const allSelected = sources.length > 0 && selectedIds.size === sources.length

  return (
    <div data-agent-markdown-sources="" className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-semibold text-muted-foreground">
          {t(
            'settings.profileCard.discoveredSourcesCount',
            '{{selected}} of {{total}} local files selected',
            { selected: selectedIds.size, total: sources.length }
          )}
        </p>
        <div className="flex items-center gap-1.5">
          {allSelected ? (
            <Button type="button" variant="ghost" size="xs" onClick={onClearSelection}>
              {t('settings.profileCard.clearSelection', 'Clear selection')}
            </Button>
          ) : (
            <Button type="button" variant="ghost" size="xs" onClick={onSelectAll}>
              {t('settings.profileCard.selectAll', 'Select all')}
            </Button>
          )}
        </div>
      </div>

      <div className="max-h-72 divide-y divide-settings-divider overflow-y-auto pr-1 scrollbar-sleek">
        {sources.map((source) => {
          const checked = selectedIds.has(source.id)
          const previewTags = source.extracted.focusAreas.slice(0, 3)
          return (
            <label
              key={source.id}
              data-source-row={source.id}
              className="flex cursor-pointer items-start gap-3 py-3"
            >
              <Checkbox
                checked={checked}
                onCheckedChange={() => onToggle(source.id)}
                aria-label={source.displayPath}
                className="mt-0.5"
              />
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground">
                    <FileText className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                    {source.fileName}
                  </span>
                  <Badge variant="compactOutline">{categoryLabel(source.category, t)}</Badge>
                  <span className="text-2xs text-muted-foreground">
                    {formatMarkdownByteSize(source.byteSize)}
                  </span>
                </div>
                <SmartTruncate
                  mode="path"
                  text={source.displayPath}
                  className="font-mono text-2xs text-muted-foreground"
                />
                {source.excerpt ? (
                  <p className="line-clamp-2 text-xs leading-5 text-foreground/80">
                    {source.excerpt}
                  </p>
                ) : null}
                {previewTags.length > 0 ? (
                  <div className="flex flex-wrap gap-1 pt-0.5">
                    {previewTags.map((tag) => (
                      <Badge key={tag} variant="compactMuted">
                        {tag}
                      </Badge>
                    ))}
                  </div>
                ) : null}
              </div>
            </label>
          )
        })}
      </div>
    </div>
  )
}
