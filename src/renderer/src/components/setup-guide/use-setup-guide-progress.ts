import { useEffect, useMemo, useState } from 'react'
import { useAppStore } from '@/store/index'
import { getLocalPreflightContext } from '@/runtime/hosts/preflight/local-preflight-context'
import { getProviderRuntimeContextKey } from '@/runtime/hosts/observations/provider-runtime-context'
import {
  KNOTPORT_CLI_SKILL_NAME,
  ORCHESTRATION_SKILL_NAME
} from '@/lib/skills/installation/agent-feature-skill-names'
import {
  GLOBAL_AGENT_SKILL_SOURCE_KINDS,
  useInstalledAgentSkill
} from '@/hooks/skills/discovery/useInstalledAgentSkills'
import { useOnboardingSkillRuntime } from '@/hooks/skills/runtime/use-onboarding-skill-runtime'
import { useBots } from '@/lib/bot-catalog'
import { useBotGroups } from '@/lib/bot-group-list'
import { botHostTarget } from '@/lib/bot-hosts'
import { usePeople } from '@/components/people/use-people'
import { subscribeLocalProfileCardChanged } from '@/components/settings/accounts/knotport/local-profile-card-sync'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { ucpRpc } from '@/components/ucp/ucp-rpc'
import {
  hasLocalProfileCardContent,
  type LocalProfileCard
} from '../../../../shared/knotport-profiles/local-profile-card'
import type { ContextConnectionSummary } from '../../../../shared/context-adapters/types'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import { getSetupGuideProgressSnapshot } from '../feature-wall/setup/feature-wall-setup-progress'
import type { FeatureWallSetupProgress } from '../feature-wall/setup/feature-wall-setup-progress'
import { deriveIntegrationConnectionStatus } from '../feature-wall/setup/integrations/use-integration-connection-status'
import { getSetupGuideProgressReady } from './setup-guide-progress-readiness'
import { localPreflightContextKey } from '../../runtime/hosts/preflight/local-preflight-context-key'

export function useSetupGuideProgress(
  shouldRefreshCoreState: boolean,
  orchestrationSkillInstalled: boolean,
  cliSkillInstalled: boolean
): FeatureWallSetupProgress {
  const settings = useAppStore((s) => s.settings)
  const preflightStatus = useAppStore((s) => s.preflightStatus)
  const preflightStatusChecked = useAppStore((s) => s.preflightStatusChecked)
  const preflightStatusContextKey = useAppStore((s) => s.preflightStatusContextKey)
  const preflightStatusError = useAppStore((s) => s.preflightStatusError)
  const preflightStatusLoading = useAppStore((s) => s.preflightStatusLoading)
  const refreshPreflightStatus = useAppStore((s) => s.refreshPreflightStatus)
  const activeSkillRuntime = useOnboardingSkillRuntime()
  const linearStatus = useAppStore((s) => s.linearStatus)
  const linearStatusChecked = useAppStore((s) => s.linearStatusChecked)
  const linearStatusContextKey = useAppStore((s) => s.linearStatusContextKey)
  const checkLinearConnection = useAppStore((s) => s.checkLinearConnection)
  const expectedPreflightContextKey = useAppStore((s) =>
    localPreflightContextKey(getLocalPreflightContext(s))
  )

  const hasRuntimeCall = typeof window.api?.runtime?.call === 'function'
  const bots = useBots()
  const groups = useBotGroups(shouldRefreshCoreState && hasRuntimeCall)
  const { snapshot: peopleSnapshot } = usePeople()
  const peopleContactCount = peopleSnapshot.kind === 'ready' ? peopleSnapshot.contacts.length : 0

  const [localProfileCard, setLocalProfileCard] = useState<LocalProfileCard | null>(null)
  const [hasConnectedConnector, setHasConnectedConnector] = useState(false)
  const [ucpResourceCount, setUcpResourceCount] = useState(0)

  const skillOptions = {
    enabled: shouldRefreshCoreState && activeSkillRuntime.enabled,
    discoveryTarget: activeSkillRuntime.discoveryTarget,
    runtimeTarget: activeSkillRuntime.discoveryRuntimeTarget,
    agent: activeSkillRuntime.agent,
    sourceKinds: GLOBAL_AGENT_SKILL_SOURCE_KINDS
  }
  const { installed: detectedCliSkillInstalled, loading: detectedCliSkillLoading } =
    useInstalledAgentSkill(KNOTPORT_CLI_SKILL_NAME, skillOptions)
  const {
    installed: detectedOrchestrationSkillInstalled,
    loading: detectedOrchestrationSkillLoading
  } = useInstalledAgentSkill(ORCHESTRATION_SKILL_NAME, skillOptions)

  const providerRuntimeContextKey = getProviderRuntimeContextKey(settings)
  const linearStatusCurrent = linearStatusContextKey === providerRuntimeContextKey
  const preflightStatusCurrent = preflightStatusContextKey === expectedPreflightContextKey

  useEffect(() => {
    if (!shouldRefreshCoreState) {
      return
    }
    if (!preflightStatusCurrent || !preflightStatusChecked) {
      void refreshPreflightStatus()
    }
    if (!linearStatusCurrent || !linearStatusChecked) {
      void checkLinearConnection()
    }
  }, [
    checkLinearConnection,
    linearStatusCurrent,
    linearStatusChecked,
    linearStatusContextKey,
    expectedPreflightContextKey,
    preflightStatusContextKey,
    preflightStatusCurrent,
    preflightStatusChecked,
    providerRuntimeContextKey,
    refreshPreflightStatus,
    shouldRefreshCoreState
  ])

  useEffect(() => {
    if (!shouldRefreshCoreState) {
      return
    }
    let cancelled = false
    if (typeof window.api?.profileCard?.getLocalProfileCard === 'function') {
      void window.api.profileCard
        .getLocalProfileCard()
        .then((card) => {
          if (!cancelled) {
            setLocalProfileCard(card)
          }
        })
        .catch(() => undefined)
    }
    const unsubscribe = subscribeLocalProfileCardChanged((card) => {
      if (!cancelled) {
        setLocalProfileCard(card)
      }
    })
    if (!hasRuntimeCall) {
      return () => {
        cancelled = true
        unsubscribe()
      }
    }
    void callRuntimeRpc<{ connections: ContextConnectionSummary[] }>(
      botHostTarget(LOCAL_EXECUTION_HOST_ID),
      'contextAdapters.listConnections',
      {}
    )
      .then((res) => {
        if (!cancelled) {
          setHasConnectedConnector(
            (res.connections ?? []).some((conn) => conn.status === 'connected')
          )
        }
      })
      .catch(() => undefined)
    void ucpRpc
      .listResources()
      .then((resources) => {
        if (!cancelled) {
          setUcpResourceCount(Array.isArray(resources) ? resources.length : 0)
        }
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
      unsubscribe()
    }
  }, [hasRuntimeCall, shouldRefreshCoreState])

  const taskSourceStatus = deriveIntegrationConnectionStatus({
    preflightStatus,
    preflightStatusChecked,
    preflightStatusContextKey,
    preflightStatusError,
    preflightStatusLoading,
    expectedPreflightContextKey,
    linearStatus,
    linearStatusChecked,
    linearStatusContextKey,
    providerRuntimeContextKey
  })

  const ready = getSetupGuideProgressReady({
    refreshEnabled: shouldRefreshCoreState,
    settingsLoaded: settings !== null,
    preflightStatusChecked: !taskSourceStatus.checking,
    linearStatusChecked: true,
    cliSkillDiscoveryLoading: detectedCliSkillLoading,
    orchestrationSkillDiscoveryLoading: detectedOrchestrationSkillLoading
  })

  return useMemo(
    () =>
      getSetupGuideProgressSnapshot({
        ready,
        settings,
        hasProfileCard: hasLocalProfileCardContent(localProfileCard),
        peopleContactCount,
        hasConnectedConnector,
        hasConnectedTaskSource: taskSourceStatus.trackerConnected,
        botCount: bots.length,
        cliSkillInstalled: shouldRefreshCoreState ? detectedCliSkillInstalled : cliSkillInstalled,
        orchestrationSkillInstalled: shouldRefreshCoreState
          ? detectedOrchestrationSkillInstalled
          : orchestrationSkillInstalled,
        groupCount: groups.length,
        ucpResourceCount
      }).rawProgress,
    [
      bots.length,
      cliSkillInstalled,
      detectedCliSkillInstalled,
      detectedOrchestrationSkillInstalled,
      groups.length,
      hasConnectedConnector,
      localProfileCard,
      orchestrationSkillInstalled,
      peopleContactCount,
      ready,
      settings,
      shouldRefreshCoreState,
      taskSourceStatus.trackerConnected,
      ucpResourceCount
    ]
  )
}
