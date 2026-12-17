import type { GlobalSettings } from '../../../../shared/settings/global-settings-types'
import { summarizeBundledSkillOutcomes } from '../../../../shared/skills/bundled/bundled-skill-summary'
import type { ConfirmationDialogContextValue } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { notifyInstalledAgentSkillsChanged } from '@/hooks/skills/discovery/installed-agent-skill-discovery'
import { translate } from '@/i18n/i18n'
import { computerUsePurpose } from '@/lib/computer-use-purpose'
import { COMPUTER_USE_SKILL_NAME } from '@/lib/skills/installation/agent-feature-skill-names'
import type { BundledSkillTarget } from '@/lib/skills/runtime/bundled-skill-target'
import {
  executeBundledSkillsOnTarget,
  planBundledSkillsOnTarget
} from '@/runtime/skills/bundled/runtime-bundled-skills-client'

type Startup = {
  settings: GlobalSettings
  save: (patch: Partial<GlobalSettings>) => Promise<void>
  signal: AbortSignal
}

export async function initializeComputerUseSkill(
  { settings, save, signal }: Startup,
  target: BundledSkillTarget
): Promise<void> {
  if (settings.computerUseSkillInitialized || settings.agentComputerUseEnabled === false) {
    return
  }
  const request = { names: [COMPUTER_USE_SKILL_NAME] }
  const planned = await planBundledSkillsOnTarget(target, request)
  if (signal.aborted || planned.kind !== 'plan') {
    return
  }
  const { plan } = planned
  const skill = plan.skills[0]
  // Only fill empty locations. Updates, migration, recovery and edits belong to the skill manager.
  if (
    plan.skills.length !== 1 ||
    skill.name !== COMPUTER_USE_SKILL_NAME ||
    !skill.ops.length ||
    skill.ops.some(
      (op) =>
        op.cleanup.length ||
        op.previous?.length ||
        (op.kind !== 'keep' &&
          (op.observed.kind !== 'absent' || !['write', 'link', 'copy'].includes(op.kind)))
    )
  ) {
    return
  }
  if (skill.ops.some((op) => op.kind !== 'keep')) {
    const result = await executeBundledSkillsOnTarget(target, plan.planDigest, request)
    notifyInstalledAgentSkillsChanged()
    if (!summarizeBundledSkillOutcomes(result).ok) {
      return
    }
  }
  if (!signal.aborted) {
    await save({ computerUseSkillInitialized: true })
  }
}

export async function offerComputerUsePermissions(
  { settings, save, signal }: Startup,
  confirm: ConfirmationDialogContextValue
): Promise<void> {
  if (settings.computerUsePermissionPromptHandled || settings.agentComputerUseEnabled === false) {
    return
  }
  const status = await window.api.computerUsePermissions.getStatus()
  if (
    signal.aborted ||
    status.platform !== 'darwin' ||
    status.sessionLocked ||
    status.helperUnavailableReason ||
    !status.helperAppPath ||
    !status.permissions.length ||
    !document.hasFocus() ||
    document.hidden
  ) {
    return
  }
  // Persist before display. Closing, declining, resetting access or quitting cannot re-arm this offer.
  await save({ computerUsePermissionPromptHandled: true })
  if (signal.aborted || !status.permissions.some((p) => p.status === 'not-granted')) {
    return
  }
  const details = translate(
    'settings.computerUse.promptDetails',
    'Accessibility lets agents click and type. Screen Recording lets them see app windows. You can change access later in Settings → Computer Use.'
  )
  const accepted = await confirm({
    title: translate('settings.computerUse.promptTitle', 'Set up Computer Use?'),
    description: [computerUsePurpose(), details].join('\n\n'),
    confirmLabel: translate('settings.computerUse.review', 'Review permissions'),
    cancelLabel: translate('settings.computerUse.notNow', 'Not now'),
    surface: 'security',
    initialFocus: 'cancel',
    ignoresOpeningGesture: 'buttons',
    signal
  })
  if (accepted && !signal.aborted) {
    await window.api.computerUsePermissions.openSetup()
  }
}
