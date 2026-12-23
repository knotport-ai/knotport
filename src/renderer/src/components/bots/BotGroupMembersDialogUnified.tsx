// Unified People + Bots actions and eligibility helpers for `BotGroupMembersDialog`.
import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import { openBotGroup } from '@/lib/bot-group-catalog'
import { refreshBotGroups } from '@/lib/bot-group-list'
import { callBotGroupRpc } from '@/lib/bot-group-rpc'
import { botRefKey } from '@/lib/bot-hosts'
import { useAppStore } from '@/store'
import type { Bot } from '../../../../shared/bot-types'
import { botFaceSeed } from '../../../../shared/bot-avatar'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import {
  BOT_GROUP_NAME_MAX_LENGTH,
  type botGroupMissing,
  botGroupNameSuggestion
} from '../../../../shared/bots/bot-group-pick'
import type {
  BotGroupMemberSpeaking,
  BotGroupSpeaking
} from '../../../../shared/bots/bot-group-speaking'
import {
  BotIdSchema,
  type BotMentionableByView,
  type ChatSnapshot,
  type GroupConversationView
} from '../../../../shared/conversations/chat-view'
import type { PreviewBotDirectoryInspection } from '../../../../shared/conversations/bot-host-wire'
import type { AccountId } from '../../../../shared/conversations/people'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import { GROUPS_GROUP_KEY } from '../../../../shared/sidebar-list/sections/group-keys'
import { sliceAtCodeUnitLimit } from '../../../../shared/text/surrogate-safe-text-slice'
import { botDirectoryMessage } from '../people/BotDirectoryNotice'
import { chatErrorSentence, getChatClientStore } from '../people/chat-client-store'
import type { ContactView } from '../people/people-view-model'
import { personFaceOf, type GroupMosaicPersonTile } from './BotGroupMosaic'
import { unfoldSidebarSection } from './bot-create-open'
import { remoteRoster } from './bot-group-members-dialog-roster'
import { botErrorText } from './bot-presentation'

export function buildGroupPeopleTiles(
  selectedPeople: readonly AccountId[],
  contacts: readonly ContactView[],
  unifiedGroup?: GroupConversationView
): GroupMosaicPersonTile[] {
  return selectedPeople.map((accountId) => {
    const contact = contacts.find((c) => c.id === accountId)
    const member = unifiedGroup?.members.find((m) => m.accountId === accountId)
    return {
      id: accountId,
      name: contact?.name ?? member?.displayName ?? accountId,
      face: contact?.face ?? personFaceOf(accountId, member?.avatarUrl ?? null)
    }
  })
}

export function canCreateGroupSelection(
  selectedPeopleCount: number,
  selectedBotsCount: number
): boolean {
  return selectedPeopleCount >= 2 || selectedBotsCount >= 1
}

export function resolveGroupDialogMissing(args: {
  isEditing: boolean
  isUnifiedMode: boolean
  unifiedGroup?: GroupConversationView
  selectedPeopleCount: number
  selectedBotsCount: number
  needsLocal: boolean
  effectiveName: string
}): string | null {
  if (!args.isEditing) {
    if (!canCreateGroupSelection(args.selectedPeopleCount, args.selectedBotsCount)) {
      return translate('bots.groups.pickPeopleOrBot', 'Pick 2+ people or at least 1 bot')
    }
    if (!args.isUnifiedMode && args.needsLocal) {
      return translate('bots.groups.pickLocalBot', 'Pick a bot on this computer')
    }
    return args.effectiveName === '' ? translate('bots.groups.nameIt', 'Name the group') : null
  }
  if (args.unifiedGroup) {
    return args.effectiveName === '' ? translate('bots.groups.nameIt', 'Name the group') : null
  }
  if (args.needsLocal) {
    return translate(
      'bots.groups.needsLocalBot',
      'This group needs at least one bot on this computer.'
    )
  }
  if (args.selectedBotsCount < 1) {
    return translate('bots.groups.pickOne', 'Pick a bot')
  }
  return args.effectiveName === '' ? translate('bots.groups.nameIt', 'Name the group') : null
}

export function withHostedBotNames(
  bots: readonly Bot[],
  hosted?: PreviewBotDirectoryInspection['accountHostedBots']
) {
  return hosted?.length
    ? bots.map((bot) => {
        const card = hosted.find((row) => row.botId === bot.id)
        return card ? { ...bot, name: card.displayName } : bot
      })
    : bots
}

export function otherGroupBotMembers(
  group: GroupConversationView | undefined,
  account: AccountId | null,
  bots: readonly Bot[]
) {
  return (group?.botMembers ?? []).filter(
    (member) =>
      member.membershipState === 'active' &&
      (member.ownerAccountId !== account || !bots.some((bot) => bot.id === member.botId))
  )
}

export function botUnavailableInCloudGroup(bot: Bot, snapshot: ChatSnapshot): boolean {
  const directory = snapshot.status === 'ready' ? snapshot.botDirectory : undefined
  if (directory?.previewEnrollment) {
    return (
      !directory.registeredLocalIds.some((id) => id === bot.id) &&
      !directory.previewEnrollment.inspection?.accountHostedBots.some((row) => row.botId === bot.id)
    )
  }
  return (
    Boolean(directory) &&
    (!bot.hostId || bot.hostId === LOCAL_EXECUTION_HOST_ID) &&
    !directory?.registeredLocalIds.some((id) => id === bot.id)
  )
}

export async function saveUnifiedGroupChanges(args: {
  unifiedGroup?: GroupConversationView
  isUnifiedCreate: boolean
  name: string
  selectedPeople: readonly AccountId[]
  initialPeople: readonly AccountId[]
  picked: readonly Bot[]
  savedKeys: readonly string[]
  order: readonly string[]
  allBots: readonly Bot[]
  mentionableByBotId?: Readonly<Record<string, BotMentionableByView>>
}): Promise<{ handled: boolean; error: string | null; createdGroup?: GroupConversationView }> {
  const chatStore = getChatClientStore()
  const chatApi = chatStore.api
  if (!chatApi) {
    return { handled: false, error: null }
  }
  const addedBots = args.picked.filter((bot) => !args.savedKeys.includes(botRefKey(bot)))
  const snapshot = chatStore.getSnapshot?.()
  if (
    (args.unifiedGroup || args.isUnifiedCreate) &&
    snapshot?.status === 'ready' &&
    addedBots.some((bot) => botUnavailableInCloudGroup(bot, snapshot))
  ) {
    return {
      handled: true,
      error:
        botDirectoryMessage(translate, snapshot.botDirectory ?? {}) ??
        translate(
          'people.chat.botNotRegistered',
          'This bot hasn’t synced yet. Try again after it connects.'
        )
    }
  }
  if (args.unifiedGroup) {
    if (args.name.trim() !== args.unifiedGroup.title.trim()) {
      const updated = await chatApi.updateGroup({
        conversationId: args.unifiedGroup.id,
        title: args.name.trim()
      })
      if (!updated.ok) {
        return { handled: true, error: chatErrorSentence(updated.error) }
      }
    }
    const addedPeople = args.selectedPeople.filter((id) => !args.initialPeople.includes(id))
    if (addedPeople.length > 0) {
      const added = await chatApi.addGroupMembers({
        conversationId: args.unifiedGroup.id,
        memberAccountIds: addedPeople
      })
      if (!added.ok) {
        return { handled: true, error: chatErrorSentence(added.error) }
      }
    }
    const conversationId = args.unifiedGroup.id
    for (const accountId of args.initialPeople.filter((id) => !args.selectedPeople.includes(id))) {
      const removed = await chatApi.removeGroupMember({ conversationId, accountId })
      if (!removed.ok) {
        return { handled: true, error: chatErrorSentence(removed.error) }
      }
    }
    for (const bot of addedBots) {
      const res = await chatApi.inviteGroupBot({
        conversationId: args.unifiedGroup.id,
        botId: BotIdSchema.parse(bot.id),
        mentionableBy: args.mentionableByBotId?.[bot.id] ?? 'members'
      })
      if (!res.ok) {
        return { handled: true, error: chatErrorSentence(res.error) }
      }
    }
    const keptBots = args.picked.filter((b) => args.savedKeys.includes(botRefKey(b)))
    for (const bot of keptBots) {
      const existing = args.unifiedGroup.botMembers.find(
        (bm) => bm.botId === bot.id && bm.membershipState === 'active'
      )
      const nextMentionable = args.mentionableByBotId?.[bot.id]
      if (existing && nextMentionable && nextMentionable !== existing.mentionableBy) {
        const res = await chatApi.updateGroupBot({
          conversationId: args.unifiedGroup.id,
          botId: BotIdSchema.parse(bot.id),
          mentionableBy: nextMentionable
        })
        if (!res.ok) {
          return { handled: true, error: chatErrorSentence(res.error) }
        }
      }
    }
    const removedBotKeys = args.savedKeys.filter((k) => !args.order.includes(k))
    for (const key of removedBotKeys) {
      const bot = args.allBots.find((b) => botRefKey(b) === key)
      if (bot) {
        const res = await chatApi.removeGroupBot({
          conversationId: args.unifiedGroup.id,
          botId: BotIdSchema.parse(bot.id)
        })
        if (!res.ok) {
          return { handled: true, error: chatErrorSentence(res.error) }
        }
      }
    }
    return { handled: true, error: null }
  }
  if (args.isUnifiedCreate) {
    const created = await chatApi.createGroup({
      title: args.name.trim(),
      memberAccountIds: args.selectedPeople,
      botMembers: args.picked.map((bot) => ({
        botId: BotIdSchema.parse(bot.id),
        displayName: bot.name,
        agentKind: bot.agent,
        avatarSeed: botFaceSeed(bot),
        mentionableBy: args.mentionableByBotId?.[bot.id] ?? 'members'
      }))
    })
    if (!created.ok) {
      return { handled: true, error: chatErrorSentence(created.error) }
    }
    unfoldSidebarSection(GROUPS_GROUP_KEY)
    const snap = chatStore.getSnapshot?.()
    if (snap?.status === 'ready' && created.value?.id) {
      useAppStore
        .getState()
        .openGroupChat({ accountId: snap.accountId, conversationId: created.value.id })
    }
    return { handled: true, error: null, createdGroup: created.value }
  }
  return { handled: false, error: null }
}

export async function copyUnifiedGroupInvite(
  unifiedGroup: GroupConversationView,
  copiedLabel: string
): Promise<string | null> {
  const api = getChatClientStore().api
  if (!api) {
    return null
  }
  const res = await api.createGroupInvite({ conversationId: unifiedGroup.id })
  if (!res.ok) {
    return chatErrorSentence(res.error)
  }
  await navigator.clipboard?.writeText(`knotport://join/${res.value.token}`)
  toast.success(copiedLabel)
  return null
}

export function closeLeftGroupTab(conversationId: GroupConversationView['id']): void {
  const state = useAppStore.getState()
  const accountId = state.groupChatTabs?.accountId ?? state.activeGroupChat?.accountId ?? null
  if (accountId) {
    state.closeGroupChatTab({ accountId, conversationId })
  }
  const after = useAppStore.getState()
  if (
    after.activeView === 'group-chat' &&
    after.activeGroupChat?.conversationId === conversationId
  ) {
    after.closeGroupChat()
  }
}

export async function leaveUnifiedGroupAction(
  unifiedGroup: GroupConversationView
): Promise<string | null> {
  const api = getChatClientStore().api
  if (!api) {
    return null
  }
  const res = await api.leaveGroup({ conversationId: unifiedGroup.id })
  if (!res.ok) {
    return chatErrorSentence(res.error)
  }
  closeLeftGroupTab(unifiedGroup.id)
  return null
}

export async function closeUnifiedGroupAction(
  unifiedGroup: GroupConversationView
): Promise<string | null> {
  const api = getChatClientStore().api
  if (!api) {
    return null
  }
  const res = await api.closeGroup({ conversationId: unifiedGroup.id })
  return res.ok ? null : chatErrorSentence(res.error)
}

export async function saveLegacyBotGroupChanges(args: {
  group?: BotGroup
  canMix: boolean
  name: string
  order: readonly string[]
  picked: readonly Bot[]
  pickHosts: ReadonlySet<string>
  allBots: readonly Bot[]
  speaking: {
    changed: boolean
    draft: BotGroupMemberSpeaking
    forNewGroup: BotGroupSpeaking
  }
}): Promise<{ saved?: BotGroup; error: string | null }> {
  try {
    const spans = args.pickHosts.size > 1 || (args.group?.remoteMembers?.length ?? 0) > 0
    const host = args.group ?? (spans ? { hostId: LOCAL_EXECUTION_HOST_ID } : args.picked[0])
    const local = args.picked.filter((bot) => bot.hostId === host.hostId)
    const remoteBots =
      args.canMix && host.hostId === LOCAL_EXECUTION_HOST_ID
        ? remoteRoster(args.order, args.allBots, args.group)
        : undefined
    const roster = {
      name: args.name.trim(),
      botIds: local.map((bot) => bot.id),
      ...(spans && remoteBots ? { remoteBots } : {})
    }
    const { group: saved } = await callBotGroupRpc<{ group: BotGroup }>(
      host,
      args.group ? 'bots.groups.update' : 'bots.groups.create',
      args.group
        ? {
            groupId: args.group.id,
            revision: args.group.revision,
            ...roster,
            ...(args.speaking.changed ? { memberSpeaking: args.speaking.draft } : {})
          }
        : { ...roster, speaking: args.speaking.forNewGroup }
    )
    await refreshBotGroups()
    return { saved, error: null }
  } catch (err) {
    return { error: botErrorText(err) }
  }
}

export function openCreatedGroup(group: BotGroup): void {
  unfoldSidebarSection(GROUPS_GROUP_KEY)
  void openBotGroup(group).catch((error: unknown) =>
    toast.error(
      translate('bots.groups.createdNotOpened', 'Created “{{name}}”, but couldn’t open it.', {
        name: group.name
      }),
      {
        id: `bot-group-open:${group.id}`,
        description: botErrorText(error),
        duration: 10000,
        action: {
          label: translate('bots.groups.retryOpen', 'Retry'),
          onClick: () => openCreatedGroup(group)
        }
      }
    )
  )
}

export function suggestGroupName(names: readonly string[]): string | null {
  if (names.length === 1) {
    const solo = names[0]?.trim()
    return solo ? sliceAtCodeUnitLimit(solo, BOT_GROUP_NAME_MAX_LENGTH) : null
  }
  const suggestion = botGroupNameSuggestion(names)
  if (!suggestion) {
    return null
  }
  const text =
    suggestion.key === 'suggestTwo'
      ? translate('bots.groups.suggestTwo', '{{a}} & {{b}}', suggestion.values)
      : suggestion.key === 'suggestThree'
        ? translate('bots.groups.suggestThree', '{{a}}, {{b}} & {{c}}', suggestion.values)
        : translate('bots.groups.suggestMore', '{{a}}, {{b}} & {{count}} more', suggestion.values)
  return sliceAtCodeUnitLimit(text, BOT_GROUP_NAME_MAX_LENGTH)
}

export function missingGroupText(missing: ReturnType<typeof botGroupMissing>): string | null {
  return missing === 'pickTwo'
    ? translate('bots.groups.pickTwo', 'Pick 2 or more bots')
    : missing === 'pickOne'
      ? translate('bots.groups.pickOne', 'Pick a bot')
      : missing === 'nameIt'
        ? translate('bots.groups.nameIt', 'Name the group')
        : null
}
