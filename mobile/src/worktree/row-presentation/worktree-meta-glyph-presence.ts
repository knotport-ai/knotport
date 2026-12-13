import type { WorktreeCardDetails } from '../../../../src/shared/worktree/row-display/card-properties'
import type { Worktree } from '../workspace-list/workspace-list-types'

export type WorktreeMetaGlyphPresence = {
  notes: boolean
  automation: boolean
  cli: boolean
  issue: boolean
  linear: boolean
  gitLabMR: boolean
}

export function getWorktreeMetaGlyphPresence(
  item: Worktree,
  details: WorktreeCardDetails
): WorktreeMetaGlyphPresence {
  return {
    notes: details.comment && (item.comment ?? '').trim().length > 0,
    automation: details.automation && item.automationCreated === true,
    cli: details.cli && item.cliCreated === true,
    issue: details.issue && (item.linkedIssue != null || item.linkedGitLabIssue != null),
    linear: details.linearIssue && Boolean(item.linkedLinearIssue),
    gitLabMR: details.pr && item.linkedGitLabMR != null
  }
}
