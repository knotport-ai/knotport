import React from 'react'
import { ChevronDown } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import type { NewWorkspaceComposerCardProps } from './new-workspace-composer-card-props'

type NewWorkspaceComposerAgentSectionProps = Pick<
  NewWorkspaceComposerCardProps,
  'advancedOpen' | 'onToggleAdvanced'
> & {
  setupFailed?: boolean
}

export function NewWorkspaceComposerAgentSection({
  advancedOpen,
  setupFailed = false,
  onToggleAdvanced
}: NewWorkspaceComposerAgentSectionProps): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="!mb-2 flex items-center gap-2">
      <Button
        type="button"
        variant="disclosure"
        size="sm"
        onClick={onToggleAdvanced}
        aria-expanded={advancedOpen}
        className="-ml-2"
      >
        {t('auto.components.NewWorkspaceComposerCard.f0470c7383', 'Advanced')}
        <ChevronDown
          className={cn(
            'size-4 transition-transform motion-reduce:transition-none',
            advancedOpen && 'rotate-180'
          )}
        />
      </Button>
      {import.meta.env.DEV && !advancedOpen && setupFailed ? (
        <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-destructive">
          <span className="size-1.5 shrink-0 rounded-full bg-destructive" aria-hidden="true" />
          {t('auto.components.NewWorkspaceComposerCard.setupFailedShort', 'Failed')}
        </span>
      ) : null}
    </div>
  )
}
