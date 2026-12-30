import { useState } from 'react'
import { Clock3, House, MessageSquare, Plus } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import type { Bot } from '../../../../shared/bot-types'
import { isBotSingleSession } from '../../../../shared/bots/chief-of-staff-policy'
import { useBotOwnChatTree } from '../bots/use-bot-chat-tree'
import { recentChats, type Destination } from './handoff-target'
import { messageTime } from './message-batch'

type Choice = Destination | 'existing'

export function HandoffDestination({
  bot,
  value,
  change
}: {
  bot: Bot
  value: Choice
  change: (choice: Choice) => void
}) {
  const t = useTranslate()
  const [query, setQuery] = useState('')
  const mode = typeof value === 'string' ? value : 'existing'
  const tree = useBotOwnChatTree(mode === 'existing' ? bot : null)
  const chats = recentChats(tree.chats, query)
  const choices = [
    ['new', Plus, t('batch.new', 'New chat')],
    ['home', House, t('batch.home', 'Home Chat')],
    ['existing', Clock3, t('batch.existing', 'Existing chat')]
  ] as const
  return (
    <>
      <div className="mt-4 text-[13px] font-medium">{t('batch.destination', 'Destination')}</div>
      <div className="batch-switch mt-2 flex-wrap">
        {choices.map(([id, Icon, label]) => (
          <button
            type="button"
            key={id}
            aria-pressed={mode === id}
            disabled={id !== 'home' && isBotSingleSession(bot)}
            onClick={() => {
              if (mode !== id) {
                setQuery('')
                change(id)
              }
            }}
          >
            <Icon />
            {label}
          </button>
        ))}
      </div>
      {mode === 'existing' && (
        <>
          <input
            type="search"
            className="batch-field"
            aria-label={t('batch.findChat', 'Search agent chats')}
            placeholder={t('batch.findChat', 'Search agent chats')}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              change('existing')
            }}
          />
          <div className="scrollbar-sleek mt-1 max-h-36 overflow-y-auto px-1">
            {tree.state === 'failed' || tree.refreshFailed ? (
              <button type="button" onClick={tree.retry}>
                {t('batch.reload', 'Could not load chats. Retry')}
              </button>
            ) : tree.state === 'loading' ? (
              <small>{t('batch.loading', 'Loading chats…')}</small>
            ) : !chats.length ? (
              <small>{t('batch.empty', 'No matching chats')}</small>
            ) : (
              chats.map((chat) => {
                const selected = typeof value === 'object' && chat.chatId === value.chatId
                return (
                  <button
                    key={chat.chatId}
                    type="button"
                    className="batch-result"
                    aria-pressed={selected}
                    onClick={() =>
                      change({ chatId: chat.chatId, sessionId: chat.liveSessionId ?? chat.chatId })
                    }
                  >
                    <MessageSquare className="size-4 shrink-0 text-muted-foreground" />
                    <strong className="flex-1 truncate">
                      {chat.title || t('batch.untitled', 'Untitled chat')}
                    </strong>
                    <small>{messageTime(chat.lastActiveAt)}</small>
                    <span className="batch-indicator size-4.5">
                      {selected && <span className="size-1.5 rounded-full bg-current" />}
                    </span>
                  </button>
                )
              })
            )}
          </div>
        </>
      )}
    </>
  )
}
