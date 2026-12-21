import { useEffect, useReducer, useState } from 'react'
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
  action: AppleAccessRequest['action'] = 'status',
  folderId?: string
): Promise<AppleStatus> {
  if (bot.hostId !== 'local') {
    return unsupportedApple
  }
  const result = await callBotRpc<AppleStatus>(bot, 'bots.apple.access', {
    botId: bot.id,
    source,
    action,
    ...(folderId ? { folderId } : {})
  })
  if (action !== 'status') {
    window.dispatchEvent(new Event(changed))
  }
  return result
}

export function useAppleAccess(bot: LocalBot, source: AppleSource, enabled = true) {
  const read = useAppleAccessRead(bot, source, enabled)
  return read.failed ? unsupportedApple : read.status
}

export function useAppleAccessRead(bot: LocalBot, source: AppleSource, enabled: boolean) {
  const { id, hostId } = bot
  const [revision, retry] = useReducer((current: number) => current + 1, 0)
  const [value, setValue] = useState<{
    id: string
    source: AppleSource
    status: AppleStatus | null
    failed: boolean
  } | null>(null)
  useEffect(() => {
    if (!enabled || hostId !== 'local') {
      return
    }
    let generation = 0
    const refresh = () => {
      const read = ++generation
      void readAppleAccess({ id, hostId }, source)
        .then(
          (status) => ({ status, failed: false }),
          () => ({ status: null, failed: true })
        )
        .then((result) => {
          if (generation === read) {
            setValue((previous) => ({
              id,
              source,
              failed: result.failed,
              status:
                result.status ??
                (previous?.id === id && previous.source === source ? previous.status : null)
            }))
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
  }, [id, source, enabled, hostId, revision])
  const current =
    enabled && hostId === 'local' && value?.id === id && value.source === source ? value : null
  return { status: current?.status ?? null, failed: current?.failed ?? false, retry }
}

export function useAppleReadiness(bot: LocalBot, ids: readonly string[]) {
  const calendar = useAppleAccess(bot, 'apple-calendar', ids.includes('apple-calendar'))
  const reminders = useAppleAccess(bot, 'apple-reminders', ids.includes('apple-reminders'))
  const contacts = useAppleAccess(bot, 'apple-contacts', ids.includes('apple-contacts'))
  const folders = useAppleAccess(bot, 'selected-folders', ids.includes('selected-folders'))
  return {
    'apple-contacts': !!contacts && appleReady(contacts),
    'selected-folders': !!folders && appleReady(folders),
    'apple-calendar': !!calendar && appleReady(calendar),
    'apple-reminders': !!reminders && appleReady(reminders)
  }
}
