import { useEffect, type RefObject } from 'react'
import type { OnboardingState } from '../../../../shared/onboarding/onboarding-state-types'
import { ensureLocalRuntimeCapabilities } from '../../runtime/hosts/capabilities/local-runtime-capabilities'
import { useAppStore } from '../../store'

export function useAttachedDesktopHydration(
  attached: boolean,
  onOnboardingLoaded: RefObject<(state: OnboardingState) => void>
): void {
  useEffect(() => {
    if (!attached) {
      return
    }
    const controller = new AbortController()
    void hydrateAttachedDesktopWindow(controller.signal, (state) =>
      onOnboardingLoaded.current(state)
    ).catch((error: unknown) => {
      if (!controller.signal.aborted) {
        console.error('Could not load the attached desktop window:', error)
      }
    })
    return () => controller.abort()
  }, [attached, onOnboardingLoaded])
}

export async function hydrateAttachedDesktopWindow(
  signal: AbortSignal,
  onOnboardingLoaded: (state: OnboardingState) => void
): Promise<void> {
  const { api } = window
  const capabilityProbe = ensureLocalRuntimeCapabilities()
  const [settings, ui, onboarding, repos] = await Promise.all([
    api.settings.get(),
    api.ui.get(),
    api.onboarding.get(),
    api.repos.list()
  ])
  signal.throwIfAborted()
  const [projectGroups, folderWorkspaces, session] = await Promise.all([
    api.projectGroups.list(),
    api.folderWorkspaces.list(),
    api.session.get(),
    capabilityProbe
  ])
  signal.throwIfAborted()
  useAppStore.setState({ settings, repos, projectGroups, folderWorkspaces })
  const state = useAppStore.getState()
  state.hydratePersistedUI(ui, 'startup')
  state.hydrateWorkspaceSession(session)
  state.hydrateTabsSession(session)
  useAppStore.setState({ workspaceSessionReady: true })
  onOnboardingLoaded(onboarding)
}
