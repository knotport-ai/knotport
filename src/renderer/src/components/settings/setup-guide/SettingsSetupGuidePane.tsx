import { useContext, useId, useState } from 'react'
import { Check, ChevronRight } from 'lucide-react'
import { StartSetupContext } from '@/app-shell/startup/automatic-guidance'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import {
  getFeatureWallSetupStepsForSection,
  type FeatureWallSetupStepId,
  type FeatureWallSetupSectionId
} from '../../../../../shared/feature-education/explore/feature-wall-setup-steps'
import { getLocalizedFeatureWallSetupChecklistCopy } from '../../feature-wall/setup/feature-wall-setup-checklist-localized-copy'
import { useSetupGuideProgress } from '../../setup-guide/use-setup-guide-progress'
import type { FeatureWallSetupProgress } from '../../feature-wall/setup/feature-wall-setup-progress'
import { SettingsSetupGuideAction } from './SettingsSetupGuideAction'
import { getSettingsSetupGuideCopy } from './settings-setup-guide-copy'

const essentials = getFeatureWallSetupStepsForSection('essentials')
const workflows = getFeatureWallSetupStepsForSection('workflows')

function SetupGuideSection({
  section,
  progress,
  expanded,
  onToggle
}: {
  section: FeatureWallSetupSectionId
  progress: FeatureWallSetupProgress
  expanded: FeatureWallSetupStepId | null
  onToggle: (id: FeatureWallSetupStepId) => void
}): React.JSX.Element {
  const t = useTranslate()
  const headingId = useId()
  const isEssentials = section === 'essentials'
  const steps = isEssentials ? essentials : workflows
  const firstOrdinal = isEssentials ? 1 : essentials.length + 1
  const doneCount = steps.filter((step) => progress.stepDone[step.id]).length

  return (
    <section aria-labelledby={headingId}>
      <div className="flex items-center justify-between gap-3 pb-2">
        <h2 id={headingId} className="text-settings-heading font-semibold">
          {isEssentials
            ? t('quickTips.sections.essentials', 'Essentials')
            : t('quickTips.sections.workflows', 'Workflows')}
        </h2>
        <span className="text-settings-detail text-muted-foreground tabular-nums">
          <span aria-hidden="true">
            {doneCount}/{steps.length}
          </span>
          <span className="sr-only">
            {t(
              'auto.components.setup.guide.SetupGuideProgressRing.dac3a4724a',
              '{{value0}} of {{value1}} setup steps complete',
              { value0: doneCount, value1: steps.length }
            )}
          </span>
        </span>
      </div>
      <ul className="divide-y divide-settings-divider border-t border-settings-divider">
        {steps.map((step, index) => {
          const open = expanded === step.id
          const done = progress.stepDone[step.id]
          const title = getLocalizedFeatureWallSetupChecklistCopy(step).name
          const { summary, tips } = getSettingsSetupGuideCopy(t, step.id)
          const rowId = `${headingId}-${step.id}`
          return (
            <li key={step.id}>
              <button
                type="button"
                className="group relative isolate grid min-h-[53px] w-full cursor-pointer grid-cols-[18px_minmax(0,1fr)_16px] items-center gap-2.5 py-2 text-left after:absolute after:-inset-x-2 after:inset-y-0 after:-z-10 after:rounded-md hover:after:bg-settings-row-hover"
                aria-expanded={open}
                aria-controls={`${rowId}-details`}
                aria-labelledby={`${rowId}-title`}
                aria-describedby={`${rowId}-summary`}
                onClick={() => onToggle(step.id)}
              >
                <span
                  aria-hidden="true"
                  className="grid place-items-center text-settings-detail text-muted-foreground tabular-nums"
                >
                  {done ? (
                    <Check className="size-[13px]" strokeWidth={1.65} />
                  ) : (
                    firstOrdinal + index
                  )}
                </span>
                <span className="min-w-0">
                  <span id={`${rowId}-title`} className="block text-settings-body font-medium">
                    {title}
                  </span>
                  <span
                    id={`${rowId}-summary`}
                    className="mt-0.5 block text-settings-detail text-muted-foreground"
                  >
                    {done ? (
                      <span className="sr-only">
                        {t(
                          'auto.components.feature.wall.FeatureWallSetupChecklist.13294d3405',
                          'Done'
                        )}
                        .{' '}
                      </span>
                    ) : null}
                    {summary}
                  </span>
                </span>
                <ChevronRight
                  aria-hidden="true"
                  className="mx-auto size-3.5 text-muted-foreground motion-safe:transition-transform group-aria-expanded:rotate-90"
                />
              </button>
              <div id={`${rowId}-details`} hidden={!open}>
                {open ? (
                  <div className="pr-4 pb-3 pl-7">
                    <ul className="mb-1.5 list-disc space-y-0.5 pl-4 text-settings-body leading-relaxed text-muted-foreground">
                      {tips.map((tip) => (
                        <li key={tip}>{tip}</li>
                      ))}
                    </ul>
                    <SettingsSetupGuideAction stepId={step.id} />
                  </div>
                ) : null}
              </div>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

export function SettingsSetupGuidePane(): React.JSX.Element {
  const t = useTranslate()
  const startSetup = useContext(StartSetupContext)
  const progress = useSetupGuideProgress(true, false, false)
  const [expanded, setExpanded] = useState<FeatureWallSetupStepId | null>(null)
  const toggle = (id: FeatureWallSetupStepId): void => {
    setExpanded((current) => (current === id ? null : id))
  }

  return (
    <div className="space-y-7">
      {startSetup ? (
        <Button type="button" size="toolbar" variant="outline" onClick={startSetup}>
          {t('quickTips.startSetup', 'Set up Knotport')}
        </Button>
      ) : null}
      <SetupGuideSection
        section="essentials"
        progress={progress}
        expanded={expanded}
        onToggle={toggle}
      />
      <SetupGuideSection
        section="workflows"
        progress={progress}
        expanded={expanded}
        onToggle={toggle}
      />
    </div>
  )
}
