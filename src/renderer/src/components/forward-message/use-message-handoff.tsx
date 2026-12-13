import { useCallback, useState } from 'react'
import { toast } from 'sonner'
import {
  AgentSessionContinuationDialog,
  type AgentSessionHandoffContext
} from '@/components/agent-session-continuation/AgentSessionContinuationDialog'
import { useKnownBotPurposes } from '@/components/bots/use-bot-purposes'
import { useTranslate } from '@/i18n/use-translate'
import { readBots } from '@/lib/bot-catalog'
import { useAppStore } from '@/store'
import type { ConversationOrigin } from '@/store/slices/ui/conversation-associated-tabs'
import {
  selectFolderWorkspaces,
  selectWorktreesByRepo
} from '@/store/workspaces/catalog/workspace-record-fields'
import type { AgentSessionContinuationRequest } from '../../../../shared/agent-session/conversation-context/agent-session-continuation'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { matchHandoffTargets, resolveSessionWorkerWorkspace } from './handoff-target-matching'

export type MessageHandOffInput = {
  text: string
  senderName?: string | null
  senderBotId?: string | null
  sourceLabel?: string | null
  worktreeId?: string | null
  workspacePath?: string | null
  groupId?: string | null
  conversationOrigin?: ConversationOrigin | null
  conversationBotIds?: readonly string[]
  conversationBotNames?: readonly string[]
}

function resolveHandOffWorkspace(
  preferredWorktreeId?: string | null,
  preferredWorkspacePath?: string | null
): { worktreeId: string; workspacePath: string } | null {
  const state = useAppStore.getState()
  const tryId = (candidateId: string | null | undefined) => {
    if (!candidateId) {
      return null
    }
    const known = state.getKnownWorktreeById(candidateId)
    if (known) {
      return { worktreeId: known.id, workspacePath: known.path }
    }
    return null
  }
  if (preferredWorktreeId) {
    const resolved = tryId(preferredWorktreeId)
    if (resolved) {
      return resolved
    }
    if (preferredWorkspacePath) {
      return { worktreeId: preferredWorktreeId, workspacePath: preferredWorkspacePath }
    }
  }
  const active = tryId(state.activeWorktreeId)
  if (active) {
    return active
  }
  const firstWorktree = Object.values(selectWorktreesByRepo(state)).flat()[0]
  if (firstWorktree) {
    return { worktreeId: firstWorktree.id, workspacePath: firstWorktree.path }
  }
  const firstFolder = selectFolderWorkspaces(state)[0]
  if (firstFolder) {
    return {
      worktreeId: folderWorkspaceKey(firstFolder.id),
      workspacePath: firstFolder.folderPath
    }
  }
  return null
}

/** Opens the AgentSessionContinuationDialog seeded with any single message (from People DMs, Groups, or Bot chats). */
export function useMessageHandOff() {
  const t = useTranslate()
  const purposes = useKnownBotPurposes()
  const [dialogState, setDialogState] = useState<{
    request: AgentSessionContinuationRequest
    handoffContext: AgentSessionHandoffContext | null
  } | null>(null)

  const open = useCallback(
    (input: MessageHandOffInput) => {
      const trimmed = input.text.trim()
      if (!trimmed) {
        return
      }
      const state = useAppStore.getState()
      const bots = readBots()
      const folderWorkspaces = selectFolderWorkspaces(state)
      let workspace: { worktreeId: string; workspacePath: string } | null = null
      let handoffContext: AgentSessionHandoffContext | null = null

      if (input.conversationOrigin) {
        // Smart Bot/Worker matching for People DMs & Groups: never blindly inherit an unrelated Bot's workspace.
        const sessionWorkerWorkspace = resolveSessionWorkerWorkspace(
          state,
          bots,
          input.worktreeId,
          input.workspacePath
        )
        const targets = matchHandoffTargets({
          messageText: trimmed,
          senderName: input.senderName,
          senderBotId: input.senderBotId,
          sourceLabel: input.sourceLabel,
          conversationBotIds: input.conversationBotIds,
          conversationBotNames: input.conversationBotNames,
          bots,
          purposes,
          projects: state.projects,
          folderWorkspaces,
          sessionWorkerWorkspace
        })
        const recommended =
          targets.bots.find((candidate) => candidate.id === targets.recommendedTargetId) ??
          targets.sessionWorker
        workspace = {
          worktreeId: recommended.worktreeId,
          workspacePath: recommended.workspacePath
        }
        handoffContext = {
          origin: input.conversationOrigin,
          targets,
          messageText: trimmed
        }
      } else {
        workspace = resolveHandOffWorkspace(input.worktreeId, input.workspacePath)
      }

      if (!workspace) {
        toast.error(
          t(
            'components.agentSessionContinuation.noWorkspace',
            'Open a workspace before handing off to an agent.'
          )
        )
        return
      }
      const who = input.senderName?.trim()
      const where = input.sourceLabel?.trim()
      const speaker = who || where
      const capturedText = speaker ? `${speaker}: ${trimmed}` : trimmed
      const sourceTitle = where || (who ? `Message from ${who}` : 'Message')
      setDialogState({
        request: {
          source: {
            sourceKind: 'chat',
            sourceAgent: null,
            sourceTitle,
            sourceWorkingDirectory: workspace.workspacePath,
            capturedText
          },
          worktreeId: workspace.worktreeId,
          workspacePath: workspace.workspacePath,
          initialCwd: workspace.workspacePath,
          groupId: input.groupId ?? null,
          launchSource: 'native_chat'
        },
        handoffContext
      })
    },
    [purposes, t]
  )

  const dialog = dialogState ? (
    <AgentSessionContinuationDialog
      open
      request={dialogState.request}
      handoffContext={dialogState.handoffContext}
      onOpenChange={(isOpen) => {
        if (!isOpen) {
          setDialogState(null)
        }
      }}
    />
  ) : null

  return { open, dialog }
}
