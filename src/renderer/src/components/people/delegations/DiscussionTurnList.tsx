// A discussion's turns, opened under its card: read only, in order, with no way to answer.
import { useLayoutEffect, useRef } from 'react'
import { Button } from '@/components/ui/button'
import { formatUiShortTimeAgo } from '@/i18n/short-time-ago'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { DelegationParticipantAvatar } from '../../conversations/InlineDelegationSlots'
import type { DelegationParticipantDisplay } from '../../conversations/InlineDelegationBlock'
import { NativeChatAgentMessageBody } from '../../native-chat/messages/rows/NativeChatAgentMessageBody'
import type { DiscussionTurn } from './use-discussion-turns'

const AT_END_PX = 24

export type DiscussionTurnsView = {
  turns: readonly DiscussionTurn[]
  loading: boolean
  failed: boolean
  retry: () => void
}

export function DiscussionTurnList({
  id,
  view: { turns, loading, failed, retry },
  participantOf
}: {
  id: string
  view: DiscussionTurnsView
  participantOf: (botId: string) => DelegationParticipantDisplay
}): React.JSX.Element {
  const t = useTranslate()
  const locale = useIntlLocale()
  const scrollRef = useRef<HTMLOListElement>(null)
  const atEndRef = useRef(true)
  // A new turn keeps a reader who was at the end there, and moves nobody else.
  useLayoutEffect(() => {
    const list = scrollRef.current
    if (list && atEndRef.current) {
      list.scrollTop = list.scrollHeight
    }
  }, [turns.length])
  return (
    <div id={id} className="flex flex-col gap-2 pt-1.5">
      <ol
        ref={scrollRef}
        // Scrollable, so it must be reachable without a pointer.
        tabIndex={0}
        aria-label={t('people.discussion.turns', 'Discussion turns')}
        onScroll={({ currentTarget: list }) => {
          atEndRef.current = list.scrollHeight - list.scrollTop - list.clientHeight < AT_END_PX
        }}
        className="scrollbar-sleek m-0 flex max-h-96 list-none flex-col gap-2.5 overflow-y-auto p-0"
      >
        {turns.map((turn) => {
          const participant = participantOf(turn.botId)
          const at = Date.parse(turn.createdAt)
          return (
            <li key={turn.index} data-discussion-turn={turn.index} className="flex gap-2">
              <span className="mt-0.5 shrink-0">
                <DelegationParticipantAvatar participant={participant} size="xs" />
              </span>
              <div className="min-w-0 flex-1 text-sm text-chat-foreground">
                <div className="flex items-baseline gap-1.5 text-xs">
                  <span className="truncate font-medium">{participant.name}</span>
                  {Number.isFinite(at) ? (
                    <time dateTime={turn.createdAt} className="shrink-0 text-chat-foreground-faint">
                      {formatUiShortTimeAgo(at, locale)}
                    </time>
                  ) : null}
                </div>
                <NativeChatAgentMessageBody content={turn.text} />
              </div>
            </li>
          )
        })}
      </ol>
      {loading ? (
        <p className="text-xs text-chat-foreground-faint">
          {t('people.discussion.loading', 'Loading turns…')}
        </p>
      ) : failed ? (
        <div className="flex items-center gap-1.5 text-xs text-chat-foreground-faint">
          {t('people.discussion.loadFailed', "Couldn't load every turn.")}
          <Button type="button" variant="ghost-muted" size="xs" onClick={retry}>
            {t('people.discussion.retry', 'Try again')}
          </Button>
        </div>
      ) : null}
      <p className="text-2xs text-chat-foreground-faint">
        {t('people.discussion.readOnly', 'Only the two bots can post here.')}
      </p>
    </div>
  )
}
