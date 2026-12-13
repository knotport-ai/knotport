import React from 'react'
import { Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { getAutomationTemplates, type AutomationTemplate } from './automation-templates'

type AutomationTemplateEmptyStateProps = {
  onOpenCreate: (template?: AutomationTemplate) => void
}

export function AutomationTemplateEmptyState({
  onOpenCreate
}: AutomationTemplateEmptyStateProps): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="mx-auto grid max-w-2xl gap-2 p-4">
      <div className="px-1 pb-1 text-[13px] leading-[18px] font-medium text-foreground">
        {t('auto.components.automations.AutomationsPage.d207ab4c25', 'Start from a template')}
      </div>
      {getAutomationTemplates().map((template) => (
        <button
          key={template.id}
          type="button"
          onClick={() => onOpenCreate(template)}
          className="rounded-md border border-border/70 bg-background px-3 py-2 text-left shadow-xs transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          <div className="text-xs font-medium text-muted-foreground">{template.category}</div>
          <div className="mt-0.5 text-[13px] leading-[18px] font-medium text-foreground">
            {template.label}
          </div>
          <div className="mt-0.5 line-clamp-2 text-xs leading-4 text-muted-foreground">
            {template.description}
          </div>
        </button>
      ))}
      <Button
        type="button"
        variant="outline"
        size="toolbar"
        className="mt-1 w-full justify-start"
        onClick={() => onOpenCreate()}
      >
        <Plus className="size-3.5" />
        {t('auto.components.automations.AutomationsPage.25060635c6', 'Add new')}
      </Button>
    </div>
  )
}
