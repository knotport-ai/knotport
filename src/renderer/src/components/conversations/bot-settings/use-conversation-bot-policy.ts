// One bot's model policy in one chat, read from and saved on the bot's own computer. A save shows at
// once and goes back to what was there when the computer refuses it.
import { useCallback, useEffect, useRef, useState } from 'react'
import { callBotRpc, type BotRef } from '@/lib/bot-hosts'
import {
  INHERIT_BOT_MODEL_POLICY,
  type BotConversationModelPolicy
} from '../../../../../shared/bots/bot-model-chain'

type PolicyRead = { policy: BotConversationModelPolicy; answersOthers: boolean }

export type ConversationBotPolicy = {
  /** `unavailable` when the bot's computer couldn't be read, such as while it is offline. */
  status: 'loading' | 'ready' | 'unavailable'
  policy: BotConversationModelPolicy
  /** False when the policy leaves no model other people's mentions may run on. */
  answersOthers: boolean
  saving: boolean
  failed: boolean
  save: (policy: BotConversationModelPolicy) => void
}

export function useConversationBotPolicy(
  bot: BotRef | undefined,
  conversationId: string
): ConversationBotPolicy {
  const hostId = bot?.hostId
  const botId = bot?.id
  const key = hostId && botId ? `${hostId}\u0000${botId}\u0000${conversationId}` : ''
  const [read, setRead] = useState<{ key: string; value: PolicyRead | null } | null>(null)
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  // Only the latest save settles what shows; an earlier answer arriving late is dropped.
  const request = useRef(0)

  useEffect(() => {
    if (!hostId || !botId) {
      return
    }
    let live = true
    callBotRpc<PolicyRead>({ hostId }, 'bots.groupModelPolicy.get', {
      botId,
      conversationId
    }).then(
      (result) => {
        if (live) {
          setRead({ key, value: { policy: result.policy, answersOthers: result.answersOthers } })
        }
      },
      () => {
        if (live) {
          setRead({ key, value: null })
        }
      }
    )
    return () => {
      live = false
    }
  }, [key, hostId, botId, conversationId])

  const current = read?.key === key ? read.value : undefined
  const save = useCallback(
    (policy: BotConversationModelPolicy): void => {
      if (!hostId || !botId || !current) {
        return
      }
      const previous = current
      const mine = ++request.current
      setRead({ key, value: { ...previous, policy } })
      setSaving(true)
      setFailed(false)
      callBotRpc<PolicyRead>({ hostId }, 'bots.groupModelPolicy.set', {
        botId,
        conversationId,
        policy
      }).then(
        (result) => {
          if (mine === request.current) {
            setRead({ key, value: { policy: result.policy, answersOthers: result.answersOthers } })
            setSaving(false)
          }
        },
        () => {
          if (mine === request.current) {
            setRead({ key, value: previous })
            setFailed(true)
            setSaving(false)
          }
        }
      )
    },
    [current, key, hostId, botId, conversationId]
  )

  return {
    status: current === undefined ? 'loading' : current === null ? 'unavailable' : 'ready',
    policy: current?.policy ?? INHERIT_BOT_MODEL_POLICY,
    answersOthers: current?.answersOthers ?? true,
    saving,
    failed,
    save
  }
}
