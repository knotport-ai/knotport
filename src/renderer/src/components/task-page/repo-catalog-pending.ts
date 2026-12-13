import type { AppState } from '@/store/types'

/**
 * No repo catalog has answered yet. A launch restored into Tasks mounts the page before the repo list lands;
 * that is loading, not "no projects".
 */
export function selectRepoCatalogPending(
  state: Pick<AppState, 'repos' | 'repoCatalogByHost'>
): boolean {
  return state.repos.length === 0 && Object.keys(state.repoCatalogByHost).length === 0
}
