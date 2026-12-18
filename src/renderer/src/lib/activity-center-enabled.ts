import type { AppState } from '@/store/types'

export function selectActivityInboxEnabled(state: Pick<AppState, 'settings'>): boolean {
  return state.settings?.experimentalActivityCenter === true
}
