import { Check } from 'lucide-react'
import type {
  FeatureWallSetupStep,
  FeatureWallSetupStepId
} from '../../../../../shared/feature-education/explore/feature-wall-setup-steps'
import { getFeatureWallSetupStepsForSection } from '../../../../../shared/feature-education/explore/feature-wall-setup-steps'
import { cn } from '@/lib/class-names'
import { useScrollEdgeFades } from '@/lib/list-interaction/use-scroll-edge-fades'
import { useTranslate } from '@/i18n/use-translate'
import type { FeatureWallSetupProgress } from './feature-wall-setup-progress'
import { getLocalizedFeatureWallSetupChecklistCopy } from './feature-wall-setup-checklist-localized-copy'
import { PermissionsAppearanceStepPanel } from '../../setup-guide/steps/PermissionsAppearanceStepPanel'
import { DefaultAgentStepPanel } from '../../setup-guide/steps/DefaultAgentStepPanel'
import { ProfilePeopleStepPanel } from '../../setup-guide/steps/ProfilePeopleStepPanel'
import { ConnectorsPermissionsStepPanel } from '../../setup-guide/steps/ConnectorsPermissionsStepPanel'
import { BotsItemsStepPanel } from '../../setup-guide/steps/BotsItemsStepPanel'
import { GroupsDelegationStepPanel } from '../../setup-guide/steps/GroupsDelegationStepPanel'
import { UcpNetworkStepPanel } from '../../setup-guide/steps/UcpNetworkStepPanel'

type FeatureWallSetupChecklistLayout = 'modal' | 'embedded'

type FeatureWallSetupChecklistProps = {
  activeStep: FeatureWallSetupStep | null
  progress: FeatureWallSetupProgress
  onSelectStep: (id: FeatureWallSetupStepId) => void
  onOrchestrationSkillInstalledChange: (installed: boolean) => void
  onCliSkillInstalledChange: (installed: boolean) => void
  /** Modal keeps a compact rail; embedded (settings pane) gets more column breathing room. */
  layout?: FeatureWallSetupChecklistLayout
}

function SetupStepRow(props: {
  step: FeatureWallSetupStep
  done: boolean
  active: boolean
  ordinal: number
  onSelect: () => void
}): React.JSX.Element {
  const { step, done, active, ordinal, onSelect } = props
  const localizedStepCopy = getLocalizedFeatureWallSetupChecklistCopy(step)
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-current={active ? 'step' : undefined}
      className={cn(
        'flex w-full items-center gap-3 rounded-md px-2.5 py-2 text-left transition-colors',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        active ? 'bg-accent' : 'hover:bg-accent/60'
      )}
    >
      <span
        className={cn(
          'flex size-5 shrink-0 items-center justify-center rounded-full border',
          done
            ? 'border-foreground bg-foreground text-background'
            : 'border-border text-muted-foreground'
        )}
      >
        {done ? (
          <Check className="size-3" strokeWidth={3} />
        ) : (
          <span className="text-2xs tabular-nums">{ordinal}</span>
        )}
      </span>
      <span
        className={cn(
          'min-w-0 flex-1 text-[13px] leading-snug',
          active
            ? 'font-medium text-foreground'
            : done
              ? 'text-muted-foreground'
              : 'text-foreground'
        )}
      >
        {localizedStepCopy.name}
      </span>
    </button>
  )
}

function SetupSection(props: {
  title: string
  steps: readonly FeatureWallSetupStep[]
  startOrdinal: number
  activeStepId: FeatureWallSetupStepId | null
  progress: FeatureWallSetupProgress
  onSelectStep: (id: FeatureWallSetupStepId) => void
}): React.JSX.Element {
  const doneCount = props.steps.filter((step) => props.progress.stepDone[step.id]).length
  return (
    <section className="space-y-2">
      <div className="flex items-center justify-between gap-3">
        <h4 className="text-2xs font-semibold text-muted-foreground">{props.title}</h4>
        <span className="text-2xs tabular-nums text-muted-foreground">
          {doneCount}/{props.steps.length}
        </span>
      </div>
      <div className="space-y-0.5">
        {props.steps.map((step, index) => (
          <SetupStepRow
            key={step.id}
            step={step}
            done={props.progress.stepDone[step.id]}
            active={props.activeStepId === step.id}
            ordinal={props.startOrdinal + index}
            onSelect={() => props.onSelectStep(step.id)}
          />
        ))}
      </div>
    </section>
  )
}

function SelectedStepAction(props: FeatureWallSetupChecklistProps): React.JSX.Element | null {
  const { activeStep } = props
  if (!activeStep) {
    return null
  }
  switch (activeStep.id) {
    case 'permissions-appearance':
      return <PermissionsAppearanceStepPanel />
    case 'default-agent':
      return <DefaultAgentStepPanel />
    case 'profile-people':
      return <ProfilePeopleStepPanel />
    case 'connectors-permissions':
      return <ConnectorsPermissionsStepPanel />
    case 'bots-items':
      return (
        <BotsItemsStepPanel
          onCliSkillInstalledChange={props.onCliSkillInstalledChange}
          onOrchestrationSkillInstalledChange={props.onOrchestrationSkillInstalledChange}
        />
      )
    case 'groups-delegation':
      return <GroupsDelegationStepPanel />
    case 'ucp-network':
      return <UcpNetworkStepPanel />
  }
}

export function FeatureWallSetupChecklist(
  props: FeatureWallSetupChecklistProps
): React.JSX.Element {
  const t = useTranslate()
  const { activeStep, progress, onSelectStep, layout = 'modal' } = props
  const isEmbedded = layout === 'embedded'
  const activeDone = activeStep ? progress.stepDone[activeStep.id] : false
  const essentialsSteps = getFeatureWallSetupStepsForSection('essentials')
  const workflowsSteps = getFeatureWallSetupStepsForSection('workflows')
  const panelFades = useScrollEdgeFades<HTMLDivElement>()

  return (
    <div
      className={cn(
        'grid h-full min-h-0',
        isEmbedded
          ? 'grid-rows-[auto_minmax(0,1fr)] gap-10 lg:grid-cols-[minmax(15rem,17rem)_minmax(0,1fr)] lg:grid-rows-[minmax(0,1fr)] lg:gap-16'
          : 'grid-rows-[auto_minmax(0,1fr)] gap-5 md:grid-cols-[minmax(210px,270px)_minmax(0,1fr)] md:grid-rows-[minmax(0,1fr)]'
      )}
    >
      <div
        className={cn(
          'scrollbar-sleek min-h-0 space-y-5 overflow-y-auto',
          isEmbedded ? 'pr-4' : 'max-h-[min(18rem,40vh)] pr-1 md:max-h-none'
        )}
      >
        <SetupSection
          title={t('quickTips.sections.essentials', 'Essentials')}
          steps={essentialsSteps}
          startOrdinal={1}
          activeStepId={activeStep?.id ?? null}
          progress={progress}
          onSelectStep={onSelectStep}
        />
        <SetupSection
          title={t('quickTips.sections.workflows', 'Workflows')}
          steps={workflowsSteps}
          startOrdinal={essentialsSteps.length + 1}
          activeStepId={activeStep?.id ?? null}
          progress={progress}
          onSelectStep={onSelectStep}
        />
      </div>

      <section
        className={cn(
          'flex min-h-0 flex-col',
          isEmbedded
            ? 'pt-10 lg:border-l lg:border-border/50 lg:pl-14 lg:pt-0'
            : 'border-t border-border pt-5 md:border-l md:border-t-0 md:pl-7 md:pt-0'
        )}
      >
        {/* Scrolls inside the bordered column so the edge fades leave the divider whole. */}
        <div
          ref={panelFades.ref}
          className={cn('scrollbar-sleek min-h-0 flex-1 overflow-y-auto', panelFades.className)}
        >
          {activeStep ? (
            <div className={cn('flex h-full flex-col', isEmbedded ? 'gap-4' : 'gap-3')}>
              <div className="flex items-center justify-between gap-4">
                <h3 className="min-w-0 text-sm font-semibold text-foreground">
                  {getLocalizedFeatureWallSetupChecklistCopy(activeStep).name}
                </h3>
                {/* Why: a "not done" pill on every open step is noise; only completion is news. */}
                {activeDone ? (
                  <span className="flex shrink-0 items-center gap-1.5 text-xs font-medium text-muted-foreground">
                    <Check className="size-3.5" />
                    {t('auto.components.feature.wall.FeatureWallSetupChecklist.13294d3405', 'Done')}
                  </span>
                ) : null}
              </div>
              <div
                className={cn('grid items-start gap-5', isEmbedded ? 'max-w-none' : 'max-w-3xl')}
              >
                <div className="min-w-0">
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    {getLocalizedFeatureWallSetupChecklistCopy(activeStep).description}
                  </p>
                  <div className={cn('min-w-0', isEmbedded ? 'mt-6' : 'mt-5')}>
                    <SelectedStepAction {...props} />
                  </div>
                </div>
              </div>
            </div>
          ) : null}
        </div>
      </section>
    </div>
  )
}
