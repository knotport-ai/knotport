// Right sidebar `Bots` tab for People 1:1 DMs and unified Group chats: the owner's bots in the chat.
import { useSyncExternalStore } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import type {
  ConversationId,
  GroupBotMemberView
} from '../../../../../shared/conversations/chat-view'
import type { AccountId } from '../../../../../shared/conversations/people'
import { useUnifiedGroups } from '../../bots/use-unified-groups'
import { getChatClientStore } from '../../people/chat-client-store'
import { contactDisplayName } from '../../people/people-view-model'
import { usePeople } from '../../people/use-people'
import { ConversationBotSettingsPanel } from './ConversationBotSettingsPanel'

const NO_MEMBERS: readonly GroupBotMemberView[] = []

/** The owner's own bots still in the chat; other members' bots are theirs to set. */
function ownActiveBots(
  members: readonly GroupBotMemberView[] | undefined,
  accountId: AccountId
): readonly GroupBotMemberView[] {
  const own = members?.filter(
    (bot) => bot.membershipState === 'active' && bot.ownerAccountId === accountId
  )
  return own?.length ? own : NO_MEMBERS
}

export default function ConversationBotsSidebarPanel(): React.JSX.Element | null {
  const activeView = useAppStore((s) => s.activeView)
  const activeContactChat = useAppStore((s) => s.activeContactChat)
  const activeGroupChat = useAppStore((s) => s.activeGroupChat)
  if (activeView === 'contact-chat' && activeContactChat) {
    return (
      <DirectChatBots
        key={`contact:${activeContactChat.accountId}:${activeContactChat.personId}`}
        accountId={activeContactChat.accountId}
        personId={activeContactChat.personId}
      />
    )
  }
  if (activeView === 'group-chat' && activeGroupChat) {
    return (
      <GroupChatBots
        key={`group:${activeGroupChat.accountId}:${activeGroupChat.conversationId}`}
        accountId={activeGroupChat.accountId}
        conversationId={activeGroupChat.conversationId}
      />
    )
  }
  return null
}

function DirectChatBots({
  accountId,
  personId
}: {
  accountId: AccountId
  personId: AccountId
}): React.JSX.Element {
  const t = useTranslate()
  const { snapshot } = usePeople()
  const person =
    snapshot.kind === 'ready' && snapshot.accountId === accountId
      ? snapshot.contacts.find((contact) => contact.id === personId)
      : undefined
  const chatStore = getChatClientStore()
  const chat = useSyncExternalStore(chatStore.subscribe, chatStore.getSnapshot)
  const conversation =
    chat.status === 'ready' && chat.accountId === accountId
      ? (chat.conversationsByPeer[personId] ?? null)
      : null
  const peerName = person ? contactDisplayName(person) : personId
  const agentsAllowed = person?.agentsAllowed ?? false
  return (
    <ConversationBotSettingsPanel
      conversationId={conversation?.id ?? null}
      audience={{ kind: 'direct', peerName }}
      members={ownActiveBots(conversation?.botMembers, accountId)}
      notice={
        person && !agentsAllowed
          ? t(
              'people.sidebar.agentAccessOff',
              '“Use my agents” is off for this contact. You can still revoke access here.'
            )
          : undefined
      }
      switchStateOf={(bot) => {
        const shared = bot.mentionableBy === 'members'
        const restricted = bot.accessScope !== 'participant_conversations'
        return {
          // Access already given can always be taken back; new access needs the contact's agent access.
          disabled:
            !conversation?.peerActive || (!shared && (restricted || !agentsAllowed || !person)),
          hint: restricted ? t('people.sidebar.privateBot', 'Private bot') : undefined
        }
      }}
    />
  )
}

function GroupChatBots({
  accountId,
  conversationId
}: {
  accountId: AccountId
  conversationId: ConversationId
}): React.JSX.Element {
  const { groups } = useUnifiedGroups()
  const group = groups.find((entry) => entry.id === conversationId) ?? null
  const closed = Boolean(group?.closedAt)
  return (
    <ConversationBotSettingsPanel
      conversationId={group ? conversationId : null}
      audience={{ kind: 'group' }}
      members={ownActiveBots(group?.botMembers, accountId)}
      switchStateOf={() => ({ disabled: closed })}
    />
  )
}
