// The workspace, chat or terminal pane an alert is about, opened from its banner or from a card.
import type { WebContents } from 'electron'
import { parsePaneKey } from '../../shared/workspace-layout/stable-pane-id'
import { getRepoIdFromWorktreeId } from '../../shared/worktree/id'

export type NotifiedPane = {
  worktreeId?: string
  paneKey?: string
  /** A chat's pane key has a synthetic leaf, so its tab is shown instead of a terminal pane. */
  chat?: boolean
}

// Repo-less folder/floating workspaces still open through their pane.
const repoOf = (worktreeId: string): string | null =>
  worktreeId.includes('::') ? getRepoIdFromWorktreeId(worktreeId) : null

export function notifiedPaneOpens({ worktreeId, paneKey }: NotifiedPane): boolean {
  return (
    Boolean(worktreeId) &&
    (repoOf(worktreeId ?? '') !== null || Boolean(paneKey && parsePaneKey(paneKey)))
  )
}

export function openNotifiedPane(
  window: Pick<WebContents, 'send'>,
  { worktreeId, paneKey, chat }: NotifiedPane
): void {
  const repoId = worktreeId ? repoOf(worktreeId) : null
  if (repoId !== null) {
    window.send('ui:activateWorktree', { repoId, worktreeId })
  }
  const pane = paneKey ? parsePaneKey(paneKey) : null
  if (!pane) {
    return
  }
  if (chat) {
    window.send('ui:focusEditorTab', {
      tabId: pane.tabId,
      worktreeId,
      paneKey,
      userInitiated: true
    })
    return
  }
  // Stable leaf IDs select the exact split pane.
  window.send('ui:focusTerminal', {
    tabId: pane.tabId,
    worktreeId,
    leafId: pane.leafId,
    ackPaneKeyOnSuccess: paneKey,
    flashFocusedPane: true,
    scrollToBottomIfOutputSinceLastView: true
  })
}
