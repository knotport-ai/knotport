import type { ComponentType } from 'react'
import { gitGraphSupport, openGitGraph } from '@/lib/source-control/graph/git-graph-tab'
import {
  GitGraph,
  FileText,
  FolderPlus,
  Globe,
  PanelRightClose,
  Play,
  Smartphone,
  SquareTerminal,
  Trash2
} from 'lucide-react'
import type { LucideProps } from 'lucide-react'
import { KnotportNetworkIcon } from '@/components/icons/KnotportNetworkIcon'
import { useAppStore } from '@/store'
import { canPairMobile } from '@/components/mobile/mobile-availability'
import { openPhonePairingPopover } from '@/components/mobile/popover/phone-pairing-popover-store'
import type { CmdJQuickActionAvailability, CmdJQuickActionContext } from './quick-action-context'
import {
  getCurrentWorkspaceActionAvailability,
  getBrowserWorkspaceActionAvailability,
  getWorkspaceScopedActionAvailability
} from './quick-action-context'
import { translate } from '@/i18n/i18n'
import { createLocalizedCatalog } from '@/i18n/localized-catalog'
import { getNativeChatSplitQuickActions } from './native-chat-split-quick-actions'
import { getEditorReloadQuickAction } from './editor-reload-quick-action'
import { getWorkspaceCodeAndLifecycleQuickActions } from './workspace-code-quick-actions'

export type CmdJQuickActionRunResult =
  | { status: 'ok' }
  | {
      status: 'unavailable'
      reason: Exclude<CmdJQuickActionAvailability, { available: true }>['reason']
    }

export type CmdJQuickAction = {
  id: string
  kind: 'action'
  title: string
  description: string
  icon: ComponentType<LucideProps>
  verbKeywords: string[]
  /** Query-bound actions must still match the live input when selected. */
  disabled?: boolean
  sourceQuery?: string
  isAvailable: (ctx: CmdJQuickActionContext) => CmdJQuickActionAvailability
  run: (ctx: CmdJQuickActionContext) => Promise<CmdJQuickActionRunResult>
}

export const CREATE_WORKSPACE_QUICK_ACTION_ID = 'create-workspace'

function workspaceActionAvailability(ctx: CmdJQuickActionContext): CmdJQuickActionAvailability {
  return getWorkspaceScopedActionAvailability(ctx)
}

function currentWorkspaceActionAvailability(
  ctx: CmdJQuickActionContext
): CmdJQuickActionAvailability {
  return getCurrentWorkspaceActionAvailability(ctx)
}

export async function runWorkspaceAction(
  ctx: CmdJQuickActionContext,
  run: (groupId: string) => Promise<void>
): Promise<CmdJQuickActionRunResult> {
  const availability = workspaceActionAvailability(ctx)
  if (!availability.available) {
    return { status: 'unavailable', reason: availability.reason }
  }
  if (!ctx.activeGroupId) {
    return { status: 'unavailable', reason: 'no-active-group' }
  }
  await run(ctx.activeGroupId)
  return { status: 'ok' }
}

export async function runBrowserWorkspaceAction(
  ctx: CmdJQuickActionContext,
  run: (groupId: string) => Promise<void>
): Promise<CmdJQuickActionRunResult> {
  const availability = getBrowserWorkspaceActionAvailability(ctx)
  if (!availability.available) {
    return { status: 'unavailable', reason: availability.reason }
  }
  return runWorkspaceAction(ctx, run)
}

function getPhoneQuickAction(): CmdJQuickAction {
  return {
    id: 'pair-phone',
    kind: 'action',
    title: translate('cmdJ.quickActions.pairPhone', 'Pair a phone'),
    description: translate(
      'cmdJ.quickActions.pairPhoneDescription',
      'Scan a QR code or type a short code in Knotport Mobile to reach this computer.'
    ),
    icon: Smartphone,
    verbKeywords: [
      translate('cmdJ.quickActions.verbs.pairPhone', 'pair phone'),
      translate('cmdJ.quickActions.verbs.mobile', 'mobile'),
      'qr',
      'phone'
    ],
    isAvailable: () =>
      canPairMobile()
        ? { available: true }
        : { available: false, reason: 'client-action-unsupported' },
    run: async () => {
      // The rail's Phone popover, not a page: chat stays live behind it.
      openPhonePairingPopover('pair')
      return { status: 'ok' }
    }
  }
}

// Keep context-heavy imports in Settings, where explanatory UI and failure states fit.
export const getCmdJQuickActions = createLocalizedCatalog((): CmdJQuickAction[] => [
  ...getWorkspaceCodeAndLifecycleQuickActions(),
  getPhoneQuickAction(),
  {
    id: 'open-network',
    kind: 'action',
    title: translate('cmdJ.quickActions.openNetwork', 'Open Network'),
    description: translate(
      'cmdJ.quickActions.openNetworkDescription',
      'Search, discover, and publish resources on Knotport Network.'
    ),
    icon: KnotportNetworkIcon,
    verbKeywords: [
      translate('cmdJ.quickActions.verbs.openNetwork', 'open network'),
      translate('cmdJ.quickActions.verbs.network', 'network'),
      translate('cmdJ.quickActions.verbs.knotportNetwork', 'knotport network'),
      translate('cmdJ.quickActions.verbs.discoverNetwork', 'discover'),
      translate('settings.sharedLinks.title', 'Shared links'),
      'shared links',
      'artifacts'
    ],
    isAvailable: () => ({ available: true }),
    run: async () => {
      useAppStore.getState().openArtifactsPage()
      return { status: 'ok' }
    }
  },
  {
    id: 'git-graph',
    kind: 'action',
    title: translate('cmdJ.quickActions.gitGraphSentence', 'Git graph'),
    description: '',
    icon: GitGraph,
    verbKeywords: ['git graph', 'commit history', 'branches'],
    isAvailable: (ctx) =>
      ctx.activeWorktreeId && gitGraphSupport(ctx.activeWorktreeId) === true
        ? { available: true }
        : { available: false, reason: 'loading' },
    run: async (ctx) => {
      if (!ctx.activeWorktreeId || gitGraphSupport(ctx.activeWorktreeId) !== true) {
        return { status: 'unavailable', reason: 'loading' }
      }
      await openGitGraph(ctx.activeWorktreeId)
      return { status: 'ok' }
    }
  },
  {
    id: 'new-browser-tab',
    kind: 'action',
    title: translate('cmdJ.quickActions.newBrowserTabSentence', 'New browser tab'),
    description: translate(
      'auto.components.cmd.j.quick.actions.784812ca24',
      'Open a browser tab in the active workspace.'
    ),
    icon: Globe,
    verbKeywords: [
      translate('auto.components.cmd.j.quick.actions.verbs.newBrowser', 'new browser'),
      translate('auto.components.cmd.j.quick.actions.verbs.newBrowserTab', 'new browser tab'),
      translate('auto.components.cmd.j.quick.actions.verbs.openBrowser', 'open browser'),
      translate('auto.components.cmd.j.quick.actions.verbs.browserTab', 'browser tab')
    ],
    isAvailable: getBrowserWorkspaceActionAvailability,
    run: (ctx) => runBrowserWorkspaceAction(ctx, ctx.openNewBrowserTab)
  },
  {
    id: 'new-browser-tab-split-right',
    kind: 'action',
    title: translate(
      'cmdJ.quickActions.newBrowserTabSplitRightSentence',
      'New browser tab in right split'
    ),
    description: translate(
      'auto.components.cmd.j.quick.actions.newBrowserTabSplitRightDescription',
      'Open a browser tab in a new split to the right.'
    ),
    icon: PanelRightClose,
    verbKeywords: [
      translate('auto.components.cmd.j.quick.actions.verbs.browserRight', 'browser right'),
      translate('auto.components.cmd.j.quick.actions.verbs.splitBrowser', 'split browser'),
      translate('auto.components.cmd.j.quick.actions.verbs.browserSplit', 'browser split')
    ],
    isAvailable: getBrowserWorkspaceActionAvailability,
    run: (ctx) =>
      runBrowserWorkspaceAction(ctx, (groupId) => ctx.openNewBrowserTab(groupId, 'right'))
  },
  {
    id: 'new-markdown-file',
    kind: 'action',
    title: translate('cmdJ.quickActions.newMarkdownFileSentence', 'New markdown file'),
    description: translate(
      'auto.components.cmd.j.quick.actions.f2a1b33f8d',
      'Create an untitled markdown file in the active workspace.'
    ),
    icon: FileText,
    verbKeywords: [
      translate('auto.components.cmd.j.quick.actions.verbs.newMarkdown', 'new markdown'),
      translate('auto.components.cmd.j.quick.actions.verbs.newMarkdownFile', 'new markdown file'),
      translate('auto.components.cmd.j.quick.actions.verbs.newMark', 'new mark'),
      translate('auto.components.cmd.j.quick.actions.verbs.newFile', 'new file'),
      translate('auto.components.cmd.j.quick.actions.verbs.markdownFile', 'markdown file')
    ],
    isAvailable: workspaceActionAvailability,
    run: (ctx) => runWorkspaceAction(ctx, ctx.openNewMarkdownFile)
  },
  {
    id: 'new-terminal-tab',
    kind: 'action',
    title: translate('cmdJ.quickActions.newTerminalTabSentence', 'New terminal tab'),
    description: translate(
      'auto.components.cmd.j.quick.actions.f70812764a',
      'Open a terminal tab in the active workspace.'
    ),
    icon: SquareTerminal,
    verbKeywords: [
      translate('auto.components.cmd.j.quick.actions.verbs.newTerminal', 'new terminal'),
      translate('auto.components.cmd.j.quick.actions.verbs.newTerminalTab', 'new terminal tab'),
      translate('auto.components.cmd.j.quick.actions.verbs.newShell', 'new shell'),
      translate('auto.components.cmd.j.quick.actions.verbs.terminalTab', 'terminal tab')
    ],
    isAvailable: workspaceActionAvailability,
    run: (ctx) => runWorkspaceAction(ctx, ctx.openNewTerminalTab)
  },
  ...getNativeChatSplitQuickActions(),
  getEditorReloadQuickAction(),
  {
    id: CREATE_WORKSPACE_QUICK_ACTION_ID,
    kind: 'action',
    title: translate('cmdJ.quickActions.createWorktreeSentence', 'Create worktree'),
    description: translate(
      'auto.components.cmd.j.quick.actions.0b1f25f796',
      'Start a new worktree.'
    ),
    icon: FolderPlus,
    verbKeywords: [
      translate('auto.components.cmd.j.quick.actions.verbs.createWorktree', 'create worktree'),
      translate('auto.components.cmd.j.quick.actions.verbs.addWorktree', 'add worktree'),
      translate('auto.components.cmd.j.quick.actions.verbs.newWorktree', 'new worktree')
    ],
    isAvailable: () => ({ available: true }),
    run: async (ctx) => {
      ctx.openCreateWorkspace()
      return { status: 'ok' }
    }
  },
  {
    id: 'delete-workspace',
    kind: 'action',
    title: translate('cmdJ.quickActions.deleteWorktreeSentence', 'Delete worktree'),
    description: translate(
      'auto.components.cmd.j.quick.actions.54853d52a2',
      'Delete the current worktree.'
    ),
    icon: Trash2,
    verbKeywords: [
      translate('auto.components.cmd.j.quick.actions.verbs.deleteWorktree', 'delete worktree'),
      translate(
        'auto.components.cmd.j.quick.actions.verbs.deleteCurrentWorktree',
        'delete current worktree'
      ),
      translate('auto.components.cmd.j.quick.actions.verbs.removeWorktree', 'remove worktree'),
      translate('auto.components.cmd.j.quick.actions.verbs.trashWorktree', 'trash worktree')
    ],
    isAvailable: currentWorkspaceActionAvailability,
    run: async (ctx) => {
      const availability = currentWorkspaceActionAvailability(ctx)
      if (!availability.available) {
        return { status: 'unavailable', reason: availability.reason }
      }
      ctx.deleteActiveWorkspace()
      return { status: 'ok' }
    }
  },
  {
    id: 'add-quick-command',
    kind: 'action',
    title: translate('cmdJ.quickActions.addQuickCommandSentence', 'Add quick command'),
    description: translate(
      'auto.components.cmd.j.quick.actions.c884a6398e',
      'Create a saved terminal command.'
    ),
    icon: Play,
    verbKeywords: [
      translate('auto.components.cmd.j.quick.actions.verbs.addQuickCommand', 'add quick command'),
      translate('auto.components.cmd.j.quick.actions.verbs.newQuickCommand', 'new quick command')
    ],
    isAvailable: () => ({ available: true }),
    run: async (ctx) => {
      ctx.openAddQuickCommand()
      return { status: 'ok' }
    }
  }
])
