import { useMemo } from 'react'
import { Folder, GitBranch, GitCommitHorizontal, Server } from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import { toast } from 'sonner'
import { useAppStore } from '@/store'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { useFocusedChatWorkers } from '@/lib/focused-chat-workers'
import { toggleWorkspaceFileExplorer } from '@/lib/workspace/code-tools/open-workspace-code-tools'
import { findIndexedRepoOwnerForHost } from '@/lib/workspace/ownership/repo-owner-index'
import { findKnownWorktreeById } from '@/store/slices/worktrees/listing/detected-worktree-meta'
import {
  selectDetectedWorktreesByRepo,
  selectFolderWorkspaces,
  selectWorktreesByRepo
} from '@/store/workspaces/catalog/workspace-record-fields'
import { usePublishedMachineName } from '@/components/machine-identity/use-published-machine-name'
import { useRuntimeHostStatusSelector } from '@/store/slices/runtime-status/views/use-runtime-status-view'
import { getWorktreeGitIdentityDisplay } from '../../../../../../shared/worktree/row-display/git-identity-display'
import {
  LOCAL_EXECUTION_HOST_ID,
  parseExecutionHostId
} from '../../../../../../shared/execution-host/execution-host'
import {
  createNativeChatComposerWorkspaceSelector,
  type NativeChatComposerWorkspaceTarget
} from './native-chat-composer-workspace'
import { NativeChatComposerBranchPicker } from './NativeChatComposerBranchPicker'
import { NativeChatComposerFooter } from './NativeChatComposerFooter'
import { NativeChatSlackMirrorItem } from '../../slack-mirror/NativeChatSlackMirrorItem'
import { NativeChatAntigravityAuthChip } from '../../antigravity-auth/NativeChatAntigravityAuthChip'

// Trim to cap height so flex centering aligns glyphs with icons; clip x only to keep descenders.
const FOOTER_TEXT =
  'min-w-0 overflow-x-clip text-ellipsis text-2xs whitespace-nowrap [text-box:trim-both_cap_alphabetic]'

export function NativeChatComposerWorkspace({
  terminalTabId,
  structuredTransport,
  pendingCreationId,
  isWorking = false
}: {
  terminalTabId: string
  pendingCreationId?: string
  structuredTransport?: NativeChatComposerWorkspaceTarget
  isWorking?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const { worktreeId, runtimeEnvironmentId } = structuredTransport ?? {}
  const creationId = pendingCreationId ?? structuredTransport?.pendingCreationId
  const hasTransport = structuredTransport !== undefined
  const selector = useMemo(
    () =>
      createNativeChatComposerWorkspaceSelector(
        terminalTabId,
        hasTransport
          ? { worktreeId, runtimeEnvironmentId: runtimeEnvironmentId ?? null }
          : undefined,
        creationId
      ),
    [terminalTabId, worktreeId, runtimeEnvironmentId, hasTransport, creationId]
  )
  const {
    worktreeId: rowWorktreeId,
    repoId,
    repoName,
    hostId,
    machine,
    checkout,
    kind,
    path,
    branch,
    head
  } = useAppStore(useShallow(selector))
  const { workers: focusedWorkers } = useFocusedChatWorkers(true)
  const activeRunWorktreeId = useMemo(() => {
    for (const worker of focusedWorkers) {
      if (worker.worktreeId && worker.worktreeId !== rowWorktreeId) {
        return worker.worktreeId
      }
    }
    return null
  }, [focusedWorkers, rowWorktreeId])
  const activeRunContext = useAppStore(
    useShallow((state) => {
      if (!activeRunWorktreeId) {
        return null
      }
      const catalog = {
        repos: state.repos,
        projectGroups: state.projectGroups,
        worktreesByRepo: selectWorktreesByRepo(state),
        folderWorkspaces: selectFolderWorkspaces(state),
        detectedWorktreesByRepo: selectDetectedWorktreesByRepo(state),
        floatingWorkspacePath: state.floatingWorkspacePath
      }
      const row =
        findKnownWorktreeById(catalog, activeRunWorktreeId, hostId ?? undefined) ??
        findKnownWorktreeById(catalog, activeRunWorktreeId)
      if (!row) {
        return null
      }
      const runHostId = row.hostId ?? hostId ?? LOCAL_EXECUTION_HOST_ID
      const repo = findIndexedRepoOwnerForHost(state.repos, row.repoId, runHostId)
      return {
        worktreeId: row.id,
        hostId: runHostId,
        repoName: repo?.displayName ?? null,
        checkout: row.displayName,
        isMainWorktree: row.isMainWorktree,
        path: row.path,
        branch: row.branch || null
      }
    })
  )
  const activeWorktreeId = useAppStore((state) => state.activeWorktreeId)
  const parsedHost = hostId ? parseExecutionHostId(hostId) : null
  const probedMachineName = useRuntimeHostStatusSelector(
    parsedHost?.kind === 'runtime' ? parsedHost.environmentId : null,
    (entry) => entry?.status?.machineName?.trim() || null
  )
  const displayedMachine =
    parsedHost?.kind === 'runtime' && machine === parsedHost.environmentId
      ? (probedMachineName ?? machine)
      : machine

  const identity = getWorktreeGitIdentityDisplay({ branch, head })
  const label =
    identity?.kind === 'branch'
      ? identity.branchName
      : identity
        ? t(
            'components.native-chat.composerWorkspace.detachedCommit',
            'Commit {{head}} (not a branch)',
            {
              head: identity.shortHead
            }
          )
        : undefined
  const identityCopyValue = identity?.kind === 'branch' ? identity.branchName : head
  const copyValue = async (value: string | undefined): Promise<void> => {
    if (!value) {
      return
    }
    try {
      await window.api.ui.writeClipboardText(value)
      toast.success(t('components.native-chat.copyMessage.copied', 'Copied'))
    } catch {
      toast.error(t('components.native-chat.composerWorkspace.copyFailed', 'Failed to copy'))
    }
  }
  const kindLabel =
    kind === 'folder'
      ? null
      : kind === 'main'
        ? t('components.native-chat.composerWorkspace.mainCheckout', 'Main checkout')
        : t('components.native-chat.composerWorkspace.worktree', 'Worktree')

  const copyIdentityButton =
    identity && label ? (
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            type="button"
            variant="chat-composer-tool"
            size="composer-context"
            className="min-w-0 max-w-full shrink justify-start"
            aria-label={t(
              'components.native-chat.composerWorkspace.copyIdentity',
              'Copy {{value0}}',
              { value0: label }
            )}
            onClick={() => void copyValue(identityCopyValue)}
          >
            {identity.kind === 'branch' ? (
              <GitBranch className="size-3" aria-hidden />
            ) : (
              <GitCommitHorizontal className="size-3" aria-hidden />
            )}
            <span className={`${FOOTER_TEXT} font-mono`}>{label}</span>
          </Button>
        </TooltipTrigger>
        <TooltipContent side="top" sideOffset={4} className="[overflow-wrap:anywhere]">
          {identity.kind === 'detached' ? identity.tooltip : label}
        </TooltipContent>
      </Tooltip>
    ) : null

  const openWorktreeContext = (
    targetId: string | undefined,
    targetHostId: typeof hostId,
    fallbackCopy: string | undefined
  ): void => {
    if (targetId && activeWorktreeId && targetId !== activeWorktreeId) {
      useAppStore.getState().setActiveWorktree(targetId, targetHostId ?? LOCAL_EXECUTION_HOST_ID)
      return
    }
    if (targetId && kind !== 'folder' && activeWorktreeId === targetId) {
      toggleWorkspaceFileExplorer(targetId)
      return
    }
    void copyValue(fallbackCopy)
  }

  const opensWorktreeContext = Boolean(
    rowWorktreeId && activeWorktreeId && (rowWorktreeId !== activeWorktreeId || kind !== 'folder')
  )
  const checkoutDisplay =
    opensWorktreeContext && identity?.kind === 'branch' && checkout === identity.branchName
      ? (repoName ?? checkout)
      : checkout
  const activeRunLabel = activeRunContext
    ? activeRunContext.repoName &&
      activeRunContext.repoName !== repoName &&
      activeRunContext.repoName !== activeRunContext.checkout &&
      !activeRunContext.isMainWorktree
      ? `${activeRunContext.repoName} / ${activeRunContext.checkout}`
      : activeRunContext.checkout
    : null

  return (
    <NativeChatComposerFooter>
      {hostId && (
        <span
          className={
            identity
              ? 'hidden min-w-0 max-w-40 shrink items-center gap-1 @lg:flex'
              : 'hidden min-w-0 max-w-40 shrink items-center gap-1 @sm:flex'
          }
        >
          <Server className="size-3 shrink-0" aria-hidden />
          {hostId === 'local' ? (
            <LocalMachineName name={displayedMachine ?? ''} />
          ) : (
            <span className={FOOTER_TEXT} title={displayedMachine}>
              {displayedMachine}
            </span>
          )}
        </span>
      )}
      {checkout && (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant="chat-composer-tool"
              size="composer-context"
              className={
                identity
                  ? 'min-w-0 max-w-2/5 shrink justify-start'
                  : 'min-w-0 max-w-64 shrink justify-start'
              }
              aria-label={
                opensWorktreeContext
                  ? t(
                      'components.native-chat.composerWorkspace.openRunWorktree',
                      'Open {{value0}}',
                      {
                        value0: checkoutDisplay
                      }
                    )
                  : t('components.native-chat.composerWorkspace.copyIdentity', 'Copy {{value0}}', {
                      value0: checkoutDisplay
                    })
              }
              onClick={() => openWorktreeContext(rowWorktreeId, hostId, checkout)}
            >
              <Folder className="size-3 shrink-0" aria-hidden />
              <span className={FOOTER_TEXT}>{checkoutDisplay}</span>
            </Button>
          </TooltipTrigger>
          <TooltipContent side="top" sideOffset={4} className="[overflow-wrap:anywhere]">
            {kindLabel && <div>{kindLabel}</div>}
            {path}
          </TooltipContent>
        </Tooltip>
      )}
      {identity && (
        <div className="flex min-w-12 flex-1 items-center">
          {identity.kind === 'branch' &&
          rowWorktreeId &&
          repoId &&
          hostId &&
          path &&
          // Direct SSH ids aren't served by the git switch route; those keep click-to-copy.
          parseExecutionHostId(hostId)?.kind !== 'ssh' ? (
            <NativeChatComposerBranchPicker
              worktreeId={rowWorktreeId}
              worktreePath={path}
              hostId={hostId}
              repoId={repoId}
              branch={identity.branchName}
              turnActive={isWorking}
              textClassName={FOOTER_TEXT}
              onCopyBranch={() => void copyValue(identity.branchName)}
              fallback={copyIdentityButton}
            />
          ) : (
            copyIdentityButton
          )}
        </div>
      )}
      {activeRunContext && activeRunLabel && (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant="chat-composer-tool"
              size="composer-context"
              className="min-w-0 max-w-48 shrink justify-start"
              aria-label={t(
                'components.native-chat.composerWorkspace.openRunWorktree',
                'Open {{value0}}',
                { value0: activeRunLabel }
              )}
              onClick={() =>
                useAppStore
                  .getState()
                  .setActiveWorktree(activeRunContext.worktreeId, activeRunContext.hostId)
              }
            >
              <GitBranch className="size-3 shrink-0" aria-hidden />
              <span className={FOOTER_TEXT}>{activeRunLabel}</span>
            </Button>
          </TooltipTrigger>
          <TooltipContent side="top" sideOffset={4} className="[overflow-wrap:anywhere]">
            <div>
              {activeRunContext.isMainWorktree
                ? t('components.native-chat.composerWorkspace.mainCheckout', 'Main checkout')
                : t('components.native-chat.composerWorkspace.worktree', 'Worktree')}
            </div>
            {activeRunContext.path}
          </TooltipContent>
        </Tooltip>
      )}
      <NativeChatSlackMirrorItem />
      <span className="ml-auto flex min-w-0 shrink items-center empty:hidden">
        <NativeChatAntigravityAuthChip textClassName={FOOTER_TEXT} />
      </span>
    </NativeChatComposerFooter>
  )
}

function LocalMachineName({ name }: { name: string }): React.JSX.Element {
  const published = usePublishedMachineName(name)
  return (
    <span className={FOOTER_TEXT} title={published ?? undefined}>
      {published}
    </span>
  )
}
