import { useMemo } from 'react'
import { SharedTaskRequests } from '../bots/items/SharedTaskRequests'
import type { NativeChatMessage } from '../../../../shared/native-chat/native-chat-types'
import type { NativeChatMessageListProps } from './native-chat-message-list-props'
import { recentBotItemReferences } from './recent-bot-item-references'

/** Tasks others asked this bot for, under its own chat's transcript. */
export function NativeChatBotTaskRequests({
  botHome,
  sessionId,
  messages,
  shown,
  runtimeContext
}: Pick<NativeChatMessageListProps, 'botHome' | 'runtimeContext'> & {
  sessionId: string | null | undefined
  messages: readonly NativeChatMessage[]
  /** The pane is visible and shows the conversation itself. */
  shown: boolean
}): React.JSX.Element | null {
  const local = runtimeContext?.target.kind === 'local'
  const referencedNumbers = useMemo(
    () => (botHome && shown && local ? recentBotItemReferences(messages) : []),
    [botHome, local, messages, shown]
  )
  return botHome && shown && sessionId ? (
    <SharedTaskRequests
      sessionId={sessionId}
      bot={botHome.bot}
      shared={local}
      referencedNumbers={referencedNumbers}
    />
  ) : null
}
