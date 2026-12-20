import { useCallback, useState } from 'react'
import { useAppStore } from '@/store/index'
import type { RuntimeClientTarget } from '../../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type { AgentSessionUnavailable } from '../../../../../../shared/agent-session/failures/agent-session-availability'

export function useNativeChatSignInIntent(sessionId: string, activeAgent: string) {
  const [request, setRequest] = useState<{
    sessionId: string
    agent: string
    signedOut?: boolean
  } | null>(null)

  const attemptSend = useCallback((agent: string) => setRequest({ sessionId, agent }), [sessionId])
  const pickProvider = useCallback(
    (agent: string, unavailable?: AgentSessionUnavailable) =>
      setRequest({ sessionId, agent, signedOut: unavailable?.reason === 'notSignedIn' }),
    [sessionId]
  )

  const current = request?.sessionId === sessionId ? request : null
  return {
    active: current?.agent === activeAgent,
    agent: current?.agent,
    alternate: current?.signedOut && current.agent !== activeAgent ? current.agent : null,
    attemptSend,
    pickProvider,
    dismiss: () => setRequest(null)
  }
}

export type NativeChatSignInIntent = ReturnType<typeof useNativeChatSignInIntent>

export function openProviderSignInSettings(host: RuntimeClientTarget, agent: string): void {
  const { openSettingsTarget, openSettingsPage } = useAppStore.getState()
  openSettingsTarget({
    pane: 'accounts',
    repoId: null,
    sectionId: `accounts-${agent}`,
    hostScope: host
  })
  openSettingsPage()
}
