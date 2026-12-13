import { useState } from 'react'
import type { LucideIcon } from 'lucide-react'
import type { SkillUsageExample } from '@/lib/skills/examples/skill-usage-example'
import { SkillUsageExampleDialog } from './SkillUsageExampleDialog'
import { SettingsGroup } from '../../settings/section-layout/SettingsGroup'
import { SettingsNavigationRow } from '../../settings/form-controls/SettingsNavigationRow'

// Share example-card dialogs so orchestration and Linear stay consistent.
export function SkillUsageExamplesSection({
  heading,
  description,
  examples,
  resolveIcon,
  slashCommand
}: {
  heading: string
  description: string
  examples: readonly SkillUsageExample[]
  resolveIcon: (example: SkillUsageExample) => LucideIcon
  slashCommand: string
}): React.JSX.Element {
  const [selectedExampleId, setSelectedExampleId] = useState<string | null>(null)

  return (
    <SettingsGroup title={heading} description={description}>
      {examples.map((example) => {
        const Icon = resolveIcon(example)
        return (
          <SettingsNavigationRow
            key={example.id}
            icon={<Icon className="size-4" />}
            title={example.title}
            description={example.summary}
            onClick={() => setSelectedExampleId(example.id)}
          />
        )
      })}

      {examples.map((example) => (
        <SkillUsageExampleDialog
          key={`${example.id}-dialog`}
          example={example}
          icon={resolveIcon(example)}
          slashCommand={slashCommand}
          open={selectedExampleId === example.id}
          onOpenChange={(open) => setSelectedExampleId(open ? example.id : null)}
        />
      ))}
    </SettingsGroup>
  )
}
