import { StartSetupContext } from '@/app-shell/startup/automatic-guidance'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '@/components/ui/button'
import { useContext, useMemo, useState } from 'react'
import {
  getFeatureWallSetupSteps,
  getFirstIncompleteFeatureWallSetupStepId
} from '../../../../../shared/feature-education/explore/feature-wall-setup-steps'
import type { FeatureWallSetupStepId } from '../../../../../shared/feature-education/explore/feature-wall-setup-steps'
import { FeatureWallSetupChecklist } from '../../feature-wall/setup/FeatureWallSetupChecklist'
import { useSetupGuideProgress } from '../../setup-guide/use-setup-guide-progress'

export function SettingsSetupGuidePane(): React.JSX.Element {
  const t = useTranslate()
  const startSetup = useContext(StartSetupContext)
  const setupSteps = useMemo(() => getFeatureWallSetupSteps(), [])
  const [orchestrationSkillInstalled, setOrchestrationSkillInstalled] = useState(false)
  const [cliSkillInstalled, setCliSkillInstalled] = useState(false)
  const progress = useSetupGuideProgress(true, orchestrationSkillInstalled, cliSkillInstalled)
  const [userSelectedStepId, setUserSelectedStepId] = useState<FeatureWallSetupStepId | null>(null)
  // Follow the first unfinished step until the user picks one.
  const activeStepId =
    userSelectedStepId ?? getFirstIncompleteFeatureWallSetupStepId(progress.stepDone)
  const activeStep = setupSteps.find((step) => step.id === activeStepId) ?? setupSteps[0] ?? null

  const handleSelectStep = (id: FeatureWallSetupStepId): void => {
    setUserSelectedStepId(id)
  }

  return (
    <div className="h-[min(740px,calc(100vh-14rem))] min-h-[540px] px-7 py-6">
      {startSetup ? (
        <Button type="button" size="sm" variant="secondary" onClick={startSetup} className="mb-3">
          {t('quickTips.startSetup', 'Set up Knotport')}
        </Button>
      ) : null}
      <FeatureWallSetupChecklist
        layout="embedded"
        activeStep={activeStep}
        progress={progress}
        onSelectStep={handleSelectStep}
        onOrchestrationSkillInstalledChange={setOrchestrationSkillInstalled}
        onCliSkillInstalledChange={setCliSkillInstalled}
      />
    </div>
  )
}
