// Cloud connectors belong to a cloud account, not to this computer. After a switch they stop answering
// until they are used once under the new account, so the page says so once per switch.
import { useState } from 'react'
import { useAppStore } from '@/store'

export type SwitchedAccount = { label: string | null; dismiss: () => void }

const storageKey = (kind: string): string => `knotport.connections.last-account.${kind}.v1`

function readLastSeen(kind: string): string | null {
  try {
    return localStorage.getItem(storageKey(kind))
  } catch {
    return null
  }
}

function saveLastSeen(kind: string, key: string): void {
  try {
    localStorage.setItem(storageKey(kind), key)
  } catch {
    // Without browser storage the hint comes back next time, which is harmless.
  }
}

/** `key`: the account now, null while it isn't known. The first account ever seen is no switch. */
export function useSwitchedAccount(
  kind: string,
  key: string | null,
  label: string | null
): SwitchedAccount | null {
  const [dismissed, setDismissed] = useState<string | null>(null)
  if (key === null || dismissed === key) {
    return null
  }
  const last = readLastSeen(kind)
  if (last === null) {
    saveLastSeen(kind, key)
    return null
  }
  if (last === key) {
    return null
  }
  return {
    label,
    dismiss: () => {
      saveLastSeen(kind, key)
      setDismissed(key)
    }
  }
}

/** This computer's own Claude sign-in, when no managed account is chosen. */
const SYSTEM_ACCOUNT = 'system'

export function useClaudeAccountSwitch(enabled: boolean): SwitchedAccount | null {
  const settings = useAppStore((state) => state.settings)
  const id = settings
    ? (settings.activeClaudeManagedAccountIdsByRuntime?.host ??
      settings.activeClaudeManagedAccountId ??
      SYSTEM_ACCOUNT)
    : null
  const label = settings?.claudeManagedAccounts?.find((account) => account.id === id)?.email ?? null
  return useSwitchedAccount('claude', enabled ? id : null, label)
}

export function useKnotportAccountSwitch(enabled: boolean): SwitchedAccount | null {
  const cloud = useAppStore((state) => state.knotportProfileAuthStatus?.cloud)
  return useSwitchedAccount(
    'knotport',
    enabled ? (cloud?.userId ?? null) : null,
    cloud?.email ?? null
  )
}
