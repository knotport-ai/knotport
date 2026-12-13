import React, { useEffect, useState } from 'react'
import { Bot, Check, Download, Layers, Loader2, Plus, Settings2 } from 'lucide-react'
import { KnotportSkillsIcon } from '@/components/icons/KnotportSkillsIcon'
import { toast } from 'sonner'
import { LazyNewBotDialog } from '@/components/bots/lazy-bot-dialogs'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  GLOBAL_AGENT_SKILL_SOURCE_KINDS,
  useInstalledAgentSkill
} from '@/hooks/skills/discovery/useInstalledAgentSkills'
import { useBundledSkillInstall } from '@/hooks/skills/installation/use-bundled-skill-install'
import { useBundledSkillInstallAction } from '@/hooks/skills/installation/use-bundled-skill-install-action'
import { useOnboardingSkillRuntime } from '@/hooks/skills/runtime/use-onboarding-skill-runtime'
import { useTranslate } from '@/i18n/use-translate'
import { useBots } from '@/lib/bot-catalog'
import { runWithFinally } from '@/lib/run-with-finally'
import {
  KNOTPORT_CLI_SKILL_NAME,
  ORCHESTRATION_SKILL_NAME
} from '@/lib/skills/installation/agent-feature-skill-names'
import { useAppStore } from '@/store/index'

export function BotsItemsStepPanel({
  onCliSkillInstalledChange,
  onOrchestrationSkillInstalledChange
}: {
  onCliSkillInstalledChange: (installed: boolean) => void
  onOrchestrationSkillInstalledChange: (installed: boolean) => void
}): React.JSX.Element {
  const t = useTranslate()
  const bots = useBots()
  const closeModal = useAppStore((s) => s.closeModal)
  const openSettingsTarget = useAppStore((s) => s.openSettingsTarget)
  const openSettingsPage = useAppStore((s) => s.openSettingsPage)
  const [newBotOpen, setNewBotOpen] = useState(false)
  const [installing, setInstalling] = useState(false)

  const runtime = useOnboardingSkillRuntime()
  const skillOptions = {
    enabled: runtime.enabled,
    discoveryTarget: runtime.discoveryTarget,
    runtimeTarget: runtime.discoveryRuntimeTarget,
    agent: runtime.agent,
    sourceKinds: GLOBAL_AGENT_SKILL_SOURCE_KINDS
  }
  const cliSkill = useInstalledAgentSkill(KNOTPORT_CLI_SKILL_NAME, skillOptions)
  const orchestrationSkill = useInstalledAgentSkill(ORCHESTRATION_SKILL_NAME, skillOptions)
  const skillInstall = useBundledSkillInstall({ target: runtime.bundledSkillTarget })
  const missingSkills = [
    ...(!cliSkill.installed ? [KNOTPORT_CLI_SKILL_NAME] : []),
    ...(!orchestrationSkill.installed ? [ORCHESTRATION_SKILL_NAME] : [])
  ]
  const installAction = useBundledSkillInstallAction(
    missingSkills.length > 0 ? missingSkills : [KNOTPORT_CLI_SKILL_NAME, ORCHESTRATION_SKILL_NAME],
    {
      enabled: runtime.enabled && missingSkills.length > 0,
      target: runtime.bundledSkillTarget,
      refreshKey: skillInstall.state.kind
    }
  )

  useEffect(() => {
    onCliSkillInstalledChange(cliSkill.installed)
  }, [cliSkill.installed, onCliSkillInstalledChange])

  useEffect(() => {
    onOrchestrationSkillInstalledChange(orchestrationSkill.installed)
  }, [onOrchestrationSkillInstalledChange, orchestrationSkill.installed])

  const bothSkillsInstalled = cliSkill.installed && orchestrationSkill.installed
  const checkingSkills = cliSkill.loading || orchestrationSkill.loading

  const handleInstallSkills = async (): Promise<void> => {
    if (installing || missingSkills.length === 0) {
      return
    }
    setInstalling(true)
    await runWithFinally(
      async () => {
        const result = await skillInstall.install(
          missingSkills,
          installAction.kind === 'replace' ? installAction.paths : undefined
        )
        if (result?.kind === 'done' && result.summary.ok) {
          toast.success(
            t('quickTips.botsItems.skillsInstalledToast', 'Knotport Bot skills installed')
          )
        }
        cliSkill.refresh()
        orchestrationSkill.refresh()
      },
      () => setInstalling(false)
    )
  }

  const openBotSettings = (): void => {
    closeModal()
    openSettingsTarget({ pane: 'bots', repoId: null })
    openSettingsPage()
  }

  return (
    <div className="max-w-3xl space-y-5">
      <div className="divide-y divide-settings-divider rounded-settings-group border border-border bg-settings-surface">
        <div className="flex items-start gap-3 px-3 py-[9px]">
          <Bot className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          <div className="min-w-0 space-y-0.5">
            <div className="text-[13px] font-medium text-foreground">
              {t('quickTips.botsItems.unifiedEntryTitle', 'Unified AI entry point')}
            </div>
            <p className="text-xs leading-relaxed text-muted-foreground">
              {t(
                'quickTips.botsItems.unifiedEntryDescription',
                'Create Bots with their own identity, model, connectors, and background workers.'
              )}
            </p>
          </div>
        </div>
        <div className="flex items-start gap-3 px-3 py-[9px]">
          <Layers className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          <div className="min-w-0 space-y-0.5">
            <div className="text-[13px] font-medium text-foreground">
              {t('quickTips.botsItems.itemsTitle', 'Items lifecycle')}
            </div>
            <p className="text-xs leading-relaxed text-muted-foreground">
              {t(
                'quickTips.botsItems.itemsDescription',
                'Track Bot progress automatically across Needs you, Working, Up next, and Done.'
              )}
            </p>
          </div>
        </div>
      </div>

      <div className="space-y-3 rounded-settings-group border border-border bg-settings-surface p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <KnotportSkillsIcon className="size-4 text-muted-foreground" />
            <h4 className="text-[13px] font-medium text-foreground">
              {t('quickTips.botsItems.skillsTitle', 'Knotport Bot skills')}
            </h4>
          </div>
          {bothSkillsInstalled ? (
            <Badge variant="dot">
              <Check className="size-3" />
              {t('auto.components.skills.skillPlanOpCopy.installed', 'Installed')}
            </Badge>
          ) : null}
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
          {[
            {
              name: KNOTPORT_CLI_SKILL_NAME,
              installed: cliSkill.installed,
              loading: cliSkill.loading,
              description: t(
                'quickTips.botsItems.cliSkillDescription',
                'Operate workspaces, terminals, and embedded browser.'
              )
            },
            {
              name: ORCHESTRATION_SKILL_NAME,
              installed: orchestrationSkill.installed,
              loading: orchestrationSkill.loading,
              description: t(
                'quickTips.botsItems.orchestrationSkillDescription',
                'Dispatch worker agents and collect results cleanly.'
              )
            }
          ].map((skill) => (
            <div
              key={skill.name}
              className="flex flex-col justify-between gap-2 rounded-md border border-border bg-background/60 px-3 py-2.5"
            >
              <div className="flex items-center justify-between gap-2">
                <code className="font-mono text-xs font-medium text-foreground">{skill.name}</code>
                <span className="text-2xs text-muted-foreground">
                  {skill.loading
                    ? t('quickTips.common.checking', 'Checking…')
                    : skill.installed
                      ? t('auto.components.skills.skillPlanOpCopy.installed', 'Installed')
                      : t('quickTips.common.notInstalled', 'Not installed')}
                </span>
              </div>
              <p className="text-2xs leading-relaxed text-muted-foreground">{skill.description}</p>
            </div>
          ))}
        </div>
        {!bothSkillsInstalled ? (
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={
                installing ||
                checkingSkills ||
                !skillInstall.ready ||
                installAction.kind === 'unsupported'
              }
              onClick={() => void handleInstallSkills()}
            >
              {installing ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <Download className="size-3.5" />
              )}
              {installing
                ? t('quickTips.botsItems.installingSkills', 'Installing skills…')
                : t('quickTips.botsItems.installSkills', 'Install Knotport skills')}
            </Button>
          </div>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" onClick={() => setNewBotOpen(true)}>
          <Plus className="size-3.5" />
          {t('bots.section.newBot', 'New bot')}
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={openBotSettings}>
          <Settings2 className="size-3.5" />
          {t('quickTips.botsItems.openBotSettings', 'Open Bot settings')}
        </Button>
        {bots.length > 0 ? (
          <span className="text-2xs text-muted-foreground tabular-nums">
            {bots.length === 1
              ? t('quickTips.botsItems.oneBot', '1 Bot ready')
              : t('quickTips.botsItems.manyBots', '{{count}} Bots ready', { count: bots.length })}
          </span>
        ) : null}
      </div>

      {newBotOpen ? (
        <LazyNewBotDialog open={newBotOpen} onOpenChange={(nextOpen) => setNewBotOpen(nextOpen)} />
      ) : null}
    </div>
  )
}
