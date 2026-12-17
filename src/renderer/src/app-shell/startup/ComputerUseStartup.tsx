import { useEffect, useRef } from 'react'
import { toast } from 'sonner'
import { KNOTPORT_CLOUD_TEAM_POLICY_FLAGS } from '../../../../shared/knotport-profiles/knotport-cloud-team-policy'
import { useConfirmationDialog } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { translate } from '@/i18n/i18n'
import { useKnotportTeamFeatureBlocked } from '@/lib/knotport-team-policy'
import { skillInstallProviderForAgent } from '@/lib/skills/agent-skill-coverage'
import { useAppStore } from '@/store/index'
import { getPairedWebClientEnvironmentId } from '../platform/paired-web-client-host'
import { isLocalDesktopHost, isWebClientLocation } from '../platform/web-client-location'
import { e2eConfig } from './e2e-config'
import { initializeComputerUseSkill, offerComputerUsePermissions } from './computer-use-startup'

export function ComputerUseStartup(): null {
  const confirm = useConfirmationDialog()
  const blocked = useKnotportTeamFeatureBlocked(KNOTPORT_CLOUD_TEAM_POLICY_FLAGS.computerUse)
  const attemptedProfile = useRef<string | null>(null)
  const profile = useAppStore((s) => s.knotportProfileAuthStatus?.activeProfileId)
  const ready = useAppStore(
    (s) =>
      s.persistedUIReady &&
      s.workspaceSessionReady &&
      !s.knotportProfileSwitching &&
      s.settings !== null &&
      s.settings.agentComputerUseEnabled !== false &&
      s.activeModal === 'none'
  )
  const environmentId = useAppStore(getPairedWebClientEnvironmentId)

  useEffect(() => {
    if (
      !profile ||
      attemptedProfile.current === profile ||
      !ready ||
      blocked ||
      !isLocalDesktopHost() ||
      e2eConfig.enabled ||
      navigator.webdriver ||
      (isWebClientLocation() && !environmentId)
    ) {
      return
    }
    const platform = window.api.platform.get().platform
    if (!['darwin', 'win32', 'linux'].includes(platform)) {
      return
    }
    const controller = new AbortController()
    const { signal } = controller
    const start = (): void => {
      if (
        signal.aborted ||
        document.hidden ||
        !document.hasFocus() ||
        attemptedProfile.current === profile
      ) {
        return
      }
      // One attempt per session even if a failed probe or installer left no persisted marker.
      attemptedProfile.current = profile
      window.removeEventListener('focus', start)
      const { settings, updateSettingsOrThrow: save } = useAppStore.getState()
      if (!settings) {
        return
      }
      const startup = { settings, save, signal }
      const agent = settings.defaultTuiAgent
      const includeAgent =
        agent && agent !== 'blank' ? skillInstallProviderForAgent(agent) : undefined
      // Tauri's own server is its desktop. Never install into the focused remote project.
      void initializeComputerUseSkill(
        startup,
        environmentId ? { kind: 'environment', environmentId } : { kind: 'local', includeAgent }
      ).catch(() => {
        // Retry transient installer failures on the next launch. Manual setup remains available.
      })
      if (platform === 'darwin') {
        void offerComputerUsePermissions(startup, confirm).catch(() => {
          if (!signal.aborted) {
            toast.error(
              translate(
                'settings.computerUse.setupFailed',
                'Could not finish Computer Use setup. Try again in Settings → Computer Use.'
              )
            )
          }
        })
      }
    }
    window.addEventListener('focus', start, { signal })
    queueMicrotask(start)
    return () => controller.abort()
  }, [blocked, confirm, environmentId, profile, ready])
  return null
}
