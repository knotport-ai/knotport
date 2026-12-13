import type { AppState } from '@/store/types'

export function selectBotsEnabled(
  _state?: Partial<Pick<AppState, 'settings' | 'knotportProfileAuthStatus'>>
): boolean {
  return true
}

export function useBotsEnabled(): boolean {
  return true
}

export function readBotsEnabled(): boolean {
  return true
}
