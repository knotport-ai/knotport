import { openBotChat } from '@/lib/bot-catalog'
import { botTarget, callBotRpc } from '@/lib/bot-hosts'
import { getAgentLabel } from '@/lib/agent-catalog/agent-catalog'
import { isTuiAgent } from '../../../../shared/agent-launch/catalog/tui-agent-config'
import { ipcOrRuntimeTargetForHostId } from '@/runtime/rpc/targets/runtime-client-target'
import { sendStructuredAgentSessionMessage } from '@/components/native-chat/session/structured/delivery/structured-agent-session-message-sender'
import { chatErrorSentence, getChatClientStore } from '@/components/people/chat-client-store'
import type { ContactView } from '@/components/people/people-view-model'
import type { Bot } from '../../../../shared/bot-types'
import type { BotGroup, BotGroupMessage } from '../../../../shared/bots/bot-group'
import {
  ClientMessageIdSchema,
  type GroupConversationView
} from '../../../../shared/conversations/chat-view'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import { createNonSecureContextUuid } from '../../../../shared/identifiers/non-secure-context-uuid'
import { ownWorkspaceValues } from '@/lib/workspace/ownership/own-workspace-entries'
import type { Tab } from '../../../../shared/workspace-layout/tab-groups/tab-types'
import {
  buildForwardedMessageMetadata,
  type ForwardedAvatarDescriptor,
  type ForwardedSenderKind
} from './forwarded-message-model'

export type ForwardMessagePayload = {
  text: string
  senderName?: string | null
  sourceLabel?: string | null
  sourceSessionId?: string | null
  senderKind?: ForwardedSenderKind | null
  senderAvatar?: ForwardedAvatarDescriptor | null
}

export type ForwardTarget =
  | {
      kind: 'bot'
      id: string
      label: string
      subtitle: string
      bot: Bot
      searchText?: string
    }
  | {
      kind: 'bot-group'
      id: string
      label: string
      subtitle: string
      group: BotGroup
      memberBots?: readonly Bot[]
      searchText?: string
    }
  | {
      kind: 'unified-group'
      id: string
      label: string
      subtitle: string
      group: GroupConversationView
      searchText?: string
    }
  | {
      kind: 'person'
      id: string
      label: string
      subtitle: string
      person: ContactView
      searchText?: string
    }
  | {
      kind: 'session'
      id: string
      label: string
      subtitle: string
      sessionId: string
      hostId: ExecutionHostId
      agent?: string | null
      searchText?: string
    }

/** Formats forwarded message text with clear sender attribution and an optional leading note. */
export function formatForwardedMessageText({
  text,
  senderName,
  sourceLabel,
  note
}: {
  text: string
  senderName?: string | null
  sourceLabel?: string | null
  note?: string | null
}): string {
  const trimmedBody = text.trim()
  const trimmedNote = note?.trim() ?? ''
  const who = senderName?.trim()
  const where = sourceLabel?.trim()
  const header = who
    ? where && where !== who
      ? `Forwarded from ${who} (${where}):`
      : `Forwarded from ${who}:`
    : where
      ? `Forwarded from ${where}:`
      : 'Forwarded message:'
  const forwarded = trimmedBody ? `${header}\n${trimmedBody}` : header
  return trimmedNote ? `${trimmedNote}\n\n${forwarded}` : forwarded
}

/** Case-insensitive multi-token filter across target label, subtitle, and search metadata. */
export function filterForwardTargets<
  T extends Pick<ForwardTarget, 'label' | 'subtitle' | 'searchText'>
>(targets: readonly T[], query: string): T[] {
  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (tokens.length === 0) {
    return [...targets]
  }
  return targets.filter((target) => {
    const haystack = `${target.label} ${target.subtitle} ${target.searchText ?? ''}`.toLowerCase()
    return tokens.every((token) => haystack.includes(token))
  })
}

/** Collects open structured agent-session tabs as recent session forward targets. */
export function collectRecentSessionTargets({
  tabsByWorktree,
  worktreeNames,
  excludeSessionId,
  limit = 10
}: {
  tabsByWorktree: Readonly<Record<string, readonly Tab[]>>
  worktreeNames: ReadonlyMap<string, string>
  excludeSessionId?: string | null
  limit?: number
}): Extract<ForwardTarget, { kind: 'session' }>[] {
  const seen = new Set<string>()
  const sessions: { target: Extract<ForwardTarget, { kind: 'session' }>; createdAt: number }[] = []
  for (const tabs of ownWorkspaceValues(tabsByWorktree)) {
    for (const tab of tabs) {
      if (tab.contentType !== 'agent-session' || !tab.entityId) {
        continue
      }
      if (excludeSessionId && tab.entityId === excludeSessionId) {
        continue
      }
      if (seen.has(tab.entityId)) {
        continue
      }
      seen.add(tab.entityId)
      const label = tab.customLabel?.trim() || tab.label || tab.entityId
      const agent =
        tab.agentSessionAgent && isTuiAgent(tab.agentSessionAgent)
          ? getAgentLabel(tab.agentSessionAgent)
          : tab.agentSessionAgent
      const workspace = worktreeNames.get(tab.worktreeId)
      const subtitle = [agent, workspace].filter(Boolean).join(' · ') || 'Session'
      sessions.push({
        createdAt: tab.createdAt ?? 0,
        target: {
          kind: 'session',
          id: `session:${tab.entityId}`,
          label,
          subtitle,
          sessionId: tab.entityId,
          hostId: tab.executionHostId ?? LOCAL_EXECUTION_HOST_ID,
          agent: tab.agentSessionAgent ?? null,
          searchText: `${label} ${subtitle}`
        }
      })
    }
  }
  return sessions
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, limit)
    .map((entry) => entry.target)
}

async function sendToStructuredSession(
  sessionId: string,
  hostId: ExecutionHostId,
  text: string
): Promise<void> {
  const sendTarget =
    hostId === LOCAL_EXECUTION_HOST_ID
      ? ({ kind: 'local' } as const)
      : ipcOrRuntimeTargetForHostId(hostId)
  if (!sendTarget) {
    throw new Error('This session host is currently unavailable.')
  }
  const sent = sendStructuredAgentSessionMessage({
    sessionId,
    target: sendTarget,
    text,
    delivery: 'queue-if-active',
    callerKeepsText: true
  })
  if (!sent) {
    throw new Error('Another message is still sending to this session.')
  }
  const outcome = await sent.outcome
  if (outcome === 'returned' || outcome === 'dropped') {
    throw new Error('Could not deliver the forwarded message.')
  }
}

/** Dispatches a forwarded message directly into the selected Bot, Group, Person DM, or Session. */
export async function dispatchForwardedMessage(
  target: ForwardTarget,
  payload: ForwardMessagePayload,
  note?: string
): Promise<void> {
  const text = formatForwardedMessageText({
    text: payload.text,
    senderName: payload.senderName,
    sourceLabel: payload.sourceLabel,
    note
  })
  const metadata = buildForwardedMessageMetadata({
    text: payload.text,
    senderName: payload.senderName,
    sourceLabel: payload.sourceLabel,
    senderKind: payload.senderKind,
    senderAvatar: payload.senderAvatar,
    note
  })
  switch (target.kind) {
    case 'bot': {
      const sessionId = target.bot.chatSessionId ?? (await openBotChat(target.bot))
      const sendTarget = botTarget(target.bot)
      const sent = sendStructuredAgentSessionMessage({
        sessionId,
        target: sendTarget,
        text,
        delivery: 'queue-if-active',
        callerKeepsText: true
      })
      if (!sent) {
        throw new Error('Another message is still sending to this bot.')
      }
      const outcome = await sent.outcome
      if (outcome === 'returned' || outcome === 'dropped') {
        throw new Error('Could not deliver the forwarded message.')
      }
      return
    }
    case 'session': {
      await sendToStructuredSession(target.sessionId, target.hostId, text)
      return
    }
    case 'bot-group': {
      await callBotRpc<{ message: BotGroupMessage }>(target.group, 'bots.groups.send', {
        groupId: target.group.id,
        revision: target.group.revision,
        messageId: createNonSecureContextUuid(),
        text
      })
      return
    }
    case 'unified-group': {
      const api = getChatClientStore().api
      if (!api) {
        throw new Error('Sign in to Knotport to forward to groups.')
      }
      const res = await api.send({
        conversationId: target.group.id,
        clientId: ClientMessageIdSchema.parse(createNonSecureContextUuid()),
        text,
        metadata
      })
      if (!res.ok) {
        throw new Error(chatErrorSentence(res.error))
      }
      return
    }
    case 'person': {
      const store = getChatClientStore()
      const api = store.api
      if (!api) {
        throw new Error('Sign in to Knotport to forward to people.')
      }
      const snapshot = store.getSnapshot()
      let conversationId =
        snapshot.status === 'ready' ? snapshot.conversationsByPeer[target.person.id]?.id : undefined
      if (!conversationId) {
        const opened = await api.open({ person: target.person.id })
        if (!opened.ok) {
          throw new Error(chatErrorSentence(opened.error))
        }
        conversationId = opened.value.id
      }
      const res = await api.send({
        conversationId,
        clientId: ClientMessageIdSchema.parse(createNonSecureContextUuid()),
        text,
        metadata
      })
      if (!res.ok) {
        throw new Error(chatErrorSentence(res.error))
      }
    }
  }
}
