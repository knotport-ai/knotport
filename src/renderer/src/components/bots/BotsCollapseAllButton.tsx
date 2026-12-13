import React from 'react'
import { SectionCollapseAllButton } from '@/components/sidebar/worktree-list/controls/SectionCollapseAllButton'
import { useTranslate } from '@/i18n/use-translate'

const TOGGLE_ATTRIBUTES = { 'data-bots-collapse-toggle': '' } as const

export function BotsCollapseAllButton({
  onCollapse
}: {
  onCollapse: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    // Above the header's fold button, so it takes its own clicks.
    <span className="relative flex">
      <SectionCollapseAllButton
        onToggle={onCollapse}
        collapseLabel={t('bots.section.collapseAll', 'Collapse all bots')}
        toggleAttributes={TOGGLE_ATTRIBUTES}
      />
    </span>
  )
}
