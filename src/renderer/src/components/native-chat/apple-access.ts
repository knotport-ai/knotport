import { useEffect, useState } from 'react'
import { callBotRpc } from '@/lib/bot-hosts'
import type { Bot } from '../../../../shared/bot-types'
import {
  appleReady,
  unsupportedApple,
  type AppleSource,
  type AppleStatus,
  type AppleAccessRequest
} from '../../../../shared/bots/apple-events'

const changed = 'knotport:apple-access-changed'
type LocalBot = Pick<Bot, 'id' | 'hostId'>
export async function readAppleAccess(
  bot: LocalBot,
  source: AppleSource,
  action: AppleAccessRequest['action'] = 'status'
): Promise<AppleStatus> {
  if (bot.hostId !== 'local') {
    return unsupportedApple
  }
  const result = await callBotRpc<AppleStatus>(bot, 'bots.apple.access', {
    botId: bot.id,
    source,
    action
  })
  if (action !== 'status') {
    window.dispatchEvent(new Event(changed))
  }
  return result
}

export function useAppleAccess(bot: LocalBot, source: AppleSource, enabled = true) {
  const { id, hostId } = bot
  const [value, setValue] = useState<{
    id: string
    source: AppleSource
    status: AppleStatus
  } | null>(null)
  useEffect(() => {
    if (!enabled || hostId !== 'local') {
      return
    }
    let generation = 0
    const refresh = () => {
      const read = ++generation
      void readAppleAccess({ id, hostId }, source)
        .catch(() => unsupportedApple)
        .then((status) => {
          if (generation === read) {
            setValue({ id, source, status })
          }
        })
    }
    refresh()
    window.addEventListener('focus', refresh)
    window.addEventListener(changed, refresh)
    return () => {
      generation++
      window.removeEventListener('focus', refresh)
      window.removeEventListener(changed, refresh)
    }
  }, [id, source, enabled, hostId])
  return enabled && hostId === 'local' && value?.id === id && value.source === source
    ? value.status
    : null
}

export function useAppleReadiness(bot: LocalBot, ids: readonly string[]) {
  const calendar = useAppleAccess(bot, 'apple-calendar', ids.includes('apple-calendar'))
  const reminders = useAppleAccess(bot, 'apple-reminders', ids.includes('apple-reminders'))
  return {
    'apple-calendar': !!calendar && appleReady(calendar),
    'apple-reminders': !!reminders && appleReady(reminders)
  }
}
