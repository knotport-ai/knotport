import { useEffect, useEffectEvent, useReducer, useRef, useState } from 'react'
import { translate } from '@/i18n/i18n'
import { describeLoadFailure } from '@/lib/errors/describe-load-failure'
import { onBotsChanged } from '@/lib/bots-changed-window-event'
import type { BotRef } from '@/lib/bot-hosts'
import { callBotGroupRpc } from '@/lib/bot-group-rpc'
import { botGroupRoomConcerned } from '../../../../shared/bots/bot-change-scope'
import {
  earlierBotGroupPage,
  readBotGroupTranscript,
  reduceBotGroupTranscript,
  type ReadRoom
} from '../../../../shared/bots/bot-group-transcript'

function curateTranscriptError(error: unknown): string {
  return describeLoadFailure(
    error,
    translate('emptyState.bots.messagesNoun', 'messages'),
    translate
  ).description
}

/** The room's transcript while visible: re-read on each host groups change that names this room (or
 *  names none), older pages on request.
 *  A thread's room is read when `threadId` is set. */
export function useBotGroupTranscript(
  group: BotRef | undefined,
  threadId: string | undefined,
  isVisible: boolean,
  setError: (message: string | null) => void
) {
  const [data, apply] = useReducer(reduceBotGroupTranscript, null)
  const [loadError, setLoadError] = useState<unknown>(null)
  const [retryCount, setRetryCount] = useState(0)
  const [loading, setLoading] = useState(false)
  const earlier = useRef<ReturnType<typeof earlierBotGroupPage>>(null)
  const groupId = group?.id
  const hostId = group?.hostId
  const sameRoom = data?.group.id === groupId && data?.group.hostId === hostId
  const active = sameRoom && data?.messages.at(-1)?.threadId === threadId ? data : null
  const roomData = useEffectEvent(() => active)
  useEffect(() => {
    if (!groupId || !hostId || !isVisible) {
      return
    }
    const ref = { hostId, id: groupId }
    let closed = false
    const readRoom: ReadRoom = (query) =>
      callBotGroupRpc(ref, 'bots.groups.read', { groupId, threadId, ...query })
    earlier.current = earlierBotGroupPage(
      readRoom,
      apply,
      (rawError) => !closed && setError(curateTranscriptError(rawError)),
      () => !closed
    )
    let request = 0
    const read = () => {
      const current = ++request
      setLoading(true)
      void readBotGroupTranscript(
        readRoom,
        roomData(),
        undefined,
        () => !closed && request === current
      )
        .then((page) => {
          if (!closed && request === current) {
            apply({ kind: 'recent', page })
            setLoadError(null)
            setError(null)
          }
        })
        .catch((error: unknown) => {
          // An older read that fails after a newer one answered says nothing: the newer answer stands.
          if (!closed && request === current) {
            setLoadError(error)
            setError(curateTranscriptError(error))
          }
        })
        .finally(() => {
          if (!closed && request === current) {
            setLoading(false)
          }
        })
    }
    read()
    const stopListening = onBotsChanged(
      (_host, scope) => {
        if (botGroupRoomConcerned(scope, groupId)) {
          read()
        }
      },
      hostId,
      { kinds: ['groups'] }
    )
    return () => {
      closed = true
      earlier.current = null
      stopListening()
    }
  }, [apply, groupId, hostId, threadId, isVisible, setError, retryCount])
  const loadEarlier = () => earlier.current?.(active)
  const retry = () => setRetryCount((count) => count + 1)
  return { data, apply, loadEarlier, loading, loadError, retry }
}
