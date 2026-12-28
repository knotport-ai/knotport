import { useEffect } from 'react'
import type { Bot } from '../../../../shared/bot-types'
import {
  botGroupOwnerMessageBlocks,
  type BotGroup,
  type BotGroupTurn as Turn
} from '../../../../shared/bots/bot-group'
import type { BotGroupRoomRow } from '../../../../shared/bots/bot-group-room-order'
import type { NativeChatMessage } from '../../../../shared/native-chat/native-chat-types'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { nativeChatRowCopyText } from '../native-chat/messages/actions/native-chat-message-copy-text'
import type { NativeChatLinkContextResolver } from '../native-chat/pane/actions/native-chat-context-menu-target'

export function buildBotGroupReaders(
  group: BotGroup | undefined,
  bots: readonly Bot[],
  messages: readonly BotGroupRoomRow[]
): (Pick<Turn, 'sessionId' | 'agent'> & { operationIds: string[] })[] {
  if (!group) {
    return []
  }
  const bySession = new Map<
    string,
    Pick<Turn, 'sessionId' | 'agent'> & { operationIds: string[] }
  >()
  for (const member of group.members) {
    const bot = bots.find(
      (candidate) => candidate.id === member.botId && candidate.hostId === group.hostId
    )
    if (bot) {
      bySession.set(member.sessionId, {
        sessionId: member.sessionId,
        agent: bot.agent,
        operationIds: []
      })
    }
  }
  for (const message of messages) {
    for (const turn of message.turns) {
      if (!turn.revoked && !turn.frozenItems && turn.error === undefined) {
        const operationIds = bySession.get(turn.sessionId)?.operationIds ?? []
        operationIds.push(turn.operationId)
        bySession.set(turn.sessionId, {
          sessionId: turn.sessionId,
          agent: turn.agent,
          operationIds
        })
      }
    }
  }
  return [...bySession.values()]
}

export function buildBotGroupOwnerRows(
  messages: readonly BotGroupRoomRow[],
  optimistic?: { id: string; previews: readonly string[] }
): Map<string, NativeChatMessage> {
  return new Map(
    messages.flatMap((message): [string, NativeChatMessage][] =>
      message.author.kind === 'owner'
        ? [
            [
              message.id,
              {
                id: message.id,
                role: 'user',
                ...(optimistic?.id === message.id
                  ? { attachmentPreviews: optimistic.previews }
                  : {}),
                blocks: botGroupOwnerMessageBlocks(message),
                timestamp: message.createdAt,
                source: 'transcript',
                ...(message.automationRun ? { automationRun: message.automationRun } : {})
              }
            ]
          ]
        : []
    )
  )
}

export function botGroupSurfaceMenu(
  fileLinkContext: NativeChatLinkContextResolver,
  roomName: string | undefined,
  group: BotGroup | undefined,
  worktreePath: string | undefined
) {
  return {
    showTerminalPaneActions: false,
    fileLinkContext,
    enableMessageHandOff: true,
    forwardContext: {
      sourceLabel: roomName ?? group?.name ?? null,
      preferredWorktreeId: group ? folderWorkspaceKey(group.folderWorkspaceId) : null,
      preferredWorkspacePath: worktreePath ?? null
    }
  }
}

/** The rows a room draws, by owner (each turn, and the room's own posts), so the shared chat menu
 *  copies any of them as a chat tab copies its rows. */
export class BotGroupTranscriptRows {
  private readonly byOwner = new Map<string, readonly NativeChatMessage[]>()

  set(owner: string, messages: readonly NativeChatMessage[]): () => void {
    this.byOwner.set(owner, messages)
    return () => {
      if (this.byOwner.get(owner) === messages) {
        this.byOwner.delete(owner)
      }
    }
  }

  /** The turn whose row this is, by its operation's id. */
  ownerOf = (messageId: string): string | undefined => {
    for (const [owner, messages] of this.byOwner) {
      if (messages.some((entry) => entry.id === messageId)) {
        return owner
      }
    }
    return undefined
  }

  messageCopyText = (messageId: string): string | null => {
    for (const messages of this.byOwner.values()) {
      const message = messages.find((entry) => entry.id === messageId)
      if (message) {
        return nativeChatRowCopyText(message)
      }
    }
    return null
  }
}

export function useBotGroupTranscriptRows(
  rows: BotGroupTranscriptRows,
  owner: string,
  messages: readonly NativeChatMessage[]
): void {
  useEffect(() => rows.set(owner, messages), [rows, owner, messages])
}
