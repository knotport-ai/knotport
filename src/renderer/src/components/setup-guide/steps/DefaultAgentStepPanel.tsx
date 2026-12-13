import { useCallback, useEffect, useMemo } from 'react'
import { AgentStep } from '@/components/onboarding/AgentStep'
import { useChatAgentDetection } from '@/components/onboarding/use-onboarding-agent-surface'
import { onboardingChatPermissionSetting } from '@/components/onboarding/use-onboarding-flow-persistence'
import { savedYoloPermissions } from '@/components/onboarding/use-onboarding-yolo-permissions'
import { useAppStore } from '@/store/index'
import type { TuiAgent } from '../../../../../shared/agent-launch/catalog/tui-agent'
import { applyAllAgentsPermission } from '../../../../../shared/agent-launch/permissions/tui-agent-permission-choice'

export function DefaultAgentStepPanel(): React.JSX.Element {
  const settings = useAppStore((s) => s.settings)
  const updateSettings = useAppStore((s) => s.updateSettings)
  const detectedAgentIds = useAppStore((s) => s.detectedAgentIds)
  const isDetectingAgents = useAppStore((s) => s.isDetectingAgents || s.isRefreshingAgents)
  const { chatAgents, chatDetected, refreshDetectedAgents } = useChatAgentDetection()

  const selectedAgent =
    settings?.defaultTuiAgent && settings.defaultTuiAgent !== 'blank'
      ? settings.defaultTuiAgent
      : null
  const detectedSet = useMemo(() => new Set(detectedAgentIds ?? []), [detectedAgentIds])

  const handleSelectAgent = useCallback(
    (agent: TuiAgent) => {
      void updateSettings({
        agentDefaultSurface: 'chat',
        defaultTuiAgent: agent
      })
    },
    [updateSettings]
  )

  const handleYoloPermissionsChange = (enabled: boolean): void => {
    if (!settings) {
      return
    }
    void updateSettings({
      ...applyAllAgentsPermission(settings, enabled ? 'full-access' : 'own'),
      ...onboardingChatPermissionSetting(settings.nativeChatPermissionMode, enabled, true)
    })
  }

  useEffect(() => {
    if (typeof window.api?.preflight?.refreshAgents !== 'function') {
      return
    }
    void Promise.resolve(refreshDetectedAgents()).catch(() => undefined)
  }, [refreshDetectedAgents])

  return (
    <div className="max-w-3xl">
      <AgentStep
        agentSurface="chat"
        showSurfaceControls={false}
        hideTerminalSection
        chatAgents={chatAgents}
        chatDetected={chatDetected}
        nativeChatProviders={settings?.nativeChatProviders}
        selectedAgent={selectedAgent}
        onSelect={handleSelectAgent}
        detectedSet={detectedSet}
        isDetecting={isDetectingAgents}
        yoloPermissions={savedYoloPermissions(settings)}
        onYoloPermissionsChange={handleYoloPermissionsChange}
      />
    </div>
  )
}
