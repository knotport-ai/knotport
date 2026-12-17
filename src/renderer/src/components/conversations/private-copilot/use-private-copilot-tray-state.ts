// Shared open/collapsed preference state machine for the Group/People Private Copilot tray.
// Ensures user-collapsed trays stay collapsed when new suggestions arrive while updating the header badge.
import { useCallback, useState } from 'react'
import type { PrivateCopilotConversationSnapshot } from '../../../../../shared/conversations/private-copilot'

type TrayPreference = 'auto' | 'open' | 'collapsed'

export function usePrivateCopilotTrayState(
  snapshot: PrivateCopilotConversationSnapshot | null,
  initialOpen = false
) {
  const [preference, setPreference] = useState<TrayPreference>(initialOpen ? 'open' : 'auto')
  const enabled = snapshot?.config.enabled ?? false
  const pendingCount = (snapshot?.suggestions ?? []).filter(
    (entry) => entry.status === 'pending'
  ).length
  const visibleTaskCount = (snapshot?.tasks ?? []).filter(
    (task) => task.status !== 'canceled'
  ).length
  const hasVisibleContent = pendingCount > 0 || visibleTaskCount > 0
  const isOpen = preference === 'open' || (preference === 'auto' && enabled && hasVisibleContent)

  const toggleFromHeader = useCallback(() => {
    setPreference((prev) => {
      const currentlyOpen =
        prev === 'open' || (prev === 'auto' && enabled && hasVisibleContent)
      return currentlyOpen ? 'collapsed' : 'open'
    })
  }, [enabled, hasVisibleContent])

  const collapse = useCallback(() => setPreference('collapsed'), [])
  const open = useCallback(() => setPreference('open'), [])
  const resetAfterDisable = useCallback(() => setPreference('auto'), [])

  return {
    isOpen,
    pendingCount,
    toggleFromHeader,
    collapse,
    open,
    resetAfterDisable
  }
}
