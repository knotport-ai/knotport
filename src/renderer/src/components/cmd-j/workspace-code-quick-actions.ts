import { FileDiff, Files, FolderPlus, Moon } from 'lucide-react'
import { runSleepWorktrees } from '@/components/sidebar/workspace-actions/sleep/sleep-worktree-flow'
import { translate } from '@/i18n/i18n'
import {
  openWorktreeCombinedDiff,
  resolveConversationCodeTargetsFromState
} from '@/lib/workspace/code-tools/open-workspace-code-tools'
import { useAppStore } from '@/store'
import type { CmdJQuickAction } from './quick-actions'

export function getWorkspaceCodeAndLifecycleQuickActions(): CmdJQuickAction[] {
  return [
    {
      id: 'add-repository',
      kind: 'action',
      title: translate('cmdJ.quickActions.addRepository', 'Add repository'),
      description: translate(
        'cmdJ.quickActions.addRepositoryDescription',
        'Register a local folder or clone a Git repository.'
      ),
      icon: FolderPlus,
      verbKeywords: ['add repository', 'add project', 'open folder', 'clone repo', 'import repo'],
      isAvailable: () => ({ available: true }),
      run: async () => {
        useAppStore.getState().openModal('add-repo')
        return { status: 'ok' }
      }
    },
    {
      id: 'view-changed-files',
      kind: 'action',
      title: translate('codeTools.viewChangedFiles', 'View changed files'),
      description: translate(
        'cmdJ.quickActions.viewChangedFilesDescription',
        'Open a unified diff of uncommitted or branch changes.'
      ),
      icon: FileDiff,
      verbKeywords: ['diff', 'changed files', 'view changes', 'git diff', 'source control'],
      isAvailable: (ctx) =>
        ctx.activeWorktreeId
          ? { available: true }
          : { available: false, reason: 'no-active-workspace' },
      run: async (ctx) => {
        if (!ctx.activeWorktreeId) {
          return { status: 'unavailable', reason: 'no-active-workspace' }
        }
        const state = useAppStore.getState()
        const targets = resolveConversationCodeTargetsFromState({
          state,
          worktreeId: ctx.activeWorktreeId
        })
        const primary = targets.find((target) => target.changes.hasDiff) ?? targets[0]
        if (!primary) {
          state.setRightSidebarTab('source-control')
          state.setRightSidebarOpen(true)
          return { status: 'ok' }
        }
        openWorktreeCombinedDiff({
          targetWorktreeId: primary.worktreeId,
          targetWorktreePath: primary.worktreePath,
          placementWorkspaceId: ctx.activeWorktreeId,
          targetGroupId: ctx.activeGroupId
        })
        return { status: 'ok' }
      }
    },
    {
      id: 'browse-files',
      kind: 'action',
      title: translate('codeTools.browseFiles', 'Browse files'),
      description: translate(
        'cmdJ.quickActions.browseFilesDescription',
        'Open the workspace file explorer in the right panel.'
      ),
      icon: Files,
      verbKeywords: ['browse files', 'explorer', 'file tree', 'open files'],
      isAvailable: (ctx) =>
        ctx.activeWorktreeId
          ? { available: true }
          : { available: false, reason: 'no-active-workspace' },
      run: async (ctx) => {
        if (!ctx.activeWorktreeId) {
          return { status: 'unavailable', reason: 'no-active-workspace' }
        }
        const state = useAppStore.getState()
        state.setRightSidebarTab('explorer')
        state.setRightSidebarOpen(true)
        return { status: 'ok' }
      }
    },
    {
      id: 'sleep-workspace',
      kind: 'action',
      title: translate('cmdJ.quickActions.sleepWorkspace', 'Sleep workspace'),
      description: translate(
        'cmdJ.quickActions.sleepWorkspaceDescription',
        'Stop terminals and put the current workspace to sleep.'
      ),
      icon: Moon,
      verbKeywords: [
        translate('cmdJ.quickActions.verbs.sleepWorkspace', 'sleep workspace'),
        translate('cmdJ.quickActions.verbs.sleepWorktree', 'sleep worktree'),
        translate('cmdJ.quickActions.verbs.pauseWorkspace', 'pause workspace')
      ],
      isAvailable: (ctx) => {
        if (ctx.activeView !== 'terminal' || !ctx.activeWorktreeId) {
          return { available: false, reason: 'no-active-workspace' }
        }
        if (ctx.isLoading) {
          return { available: false, reason: 'loading' }
        }
        return { available: true }
      },
      run: async (ctx) => {
        if (ctx.activeView !== 'terminal' || !ctx.activeWorktreeId) {
          return { status: 'unavailable', reason: 'no-active-workspace' }
        }
        if (ctx.isLoading) {
          return { status: 'unavailable', reason: 'loading' }
        }
        void runSleepWorktrees([ctx.activeWorktreeId])
        return { status: 'ok' }
      }
    }
  ]
}
