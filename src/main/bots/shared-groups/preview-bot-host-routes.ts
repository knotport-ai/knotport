import type { BotId } from '../../../shared/conversations/chat-view'
import {
  parseBotHostEnrollment,
  parseBotHostEnrolledSync,
  parseBotHostInspection
} from '../../../shared/conversations/bot-host-wire'
import type { AccountId } from '../../../shared/conversations/people'
import type { RegisterBotPayload } from '../../people/chat/chat-sync-agent-run-routes'
import { ChatRequestError } from '../../people/chat/chat-sync-client'
import type { SyncAuth } from '../../people/people-sync-client'

type PreviewBotRoute = { bot_id: BotId; enrollment_id: string; retire: boolean }
export type PreviewBotHostPayloads = {
  enroll_new: { bot: RegisterBotPayload; enrollment_id: string }
  sync_enrolled:
    | PreviewBotRoute
    | { bot_id: BotId; enrollment_id: string; opt_in: true }
    | { inspect_bot_ids: readonly BotId[] }
}

type PreviewBotHostSender = {
  [Operation in keyof PreviewBotHostPayloads]: (
    auth: SyncAuth,
    accountId: AccountId,
    payload: PreviewBotHostPayloads[Operation],
    isCurrent: () => boolean
  ) => Promise<unknown>
}

export function createPreviewBotHostRoutes(
  send: PreviewBotHostSender,
  activate: (auth: SyncAuth, accountId: AccountId, isCurrent: () => boolean) => Promise<void>
) {
  return {
    async syncPreviewBot(
      auth: SyncAuth,
      accountId: AccountId,
      route: PreviewBotRoute,
      optIn: RegisterBotPayload | 'existing' | undefined,
      canActivate: boolean,
      isCurrent: () => boolean
    ): Promise<void> {
      const syncLease = async () => {
        const result = parseBotHostEnrolledSync(
          await send.sync_enrolled(auth, accountId, route, isCurrent)
        )
        if (
          result.bot_id !== route.bot_id ||
          result.enrollment_id !== route.enrollment_id ||
          result.retired !== route.retire
        ) {
          throw new Error('Bot sync did not match the requested Preview bot route')
        }
      }
      const sync = async (): Promise<void> => {
        if (optIn) {
          let enrollment: unknown
          if (optIn === 'existing') {
            try {
              enrollment = await send.sync_enrolled(
                auth,
                accountId,
                {
                  bot_id: route.bot_id,
                  enrollment_id: route.enrollment_id,
                  opt_in: true
                },
                isCurrent
              )
            } catch (error) {
              if (
                !(error instanceof ChatRequestError) ||
                error.statusCode !== 400 ||
                error.errorCode !== 'INVALID_REQUEST' ||
                route.retire
              ) {
                throw error
              }
              // The rollback server can confirm a saved enrollment using its exact lease renewal.
              await syncLease()
              return
            }
          } else {
            enrollment = await send.enroll_new(
              auth,
              accountId,
              {
                bot: optIn,
                enrollment_id: route.enrollment_id
              },
              isCurrent
            )
          }
          const result = parseBotHostEnrollment(enrollment)
          if (result.bot.bot_id !== route.bot_id || result.enrollment_id !== route.enrollment_id) {
            throw new Error('Bot enrollment did not match the requested Preview bot')
          }
          if (result.created) {
            return
          }
        }
        await syncLease()
      }
      try {
        await sync()
      } catch (error) {
        if (
          !canActivate ||
          !isCurrent() ||
          !(error instanceof ChatRequestError) ||
          (error.errorCode !== 'BOT_HOST_ACTIVATION_REQUIRED' &&
            error.errorCode !== 'BOT_REPRESENTATION_CHANGED')
        ) {
          throw error
        }
        await activate(auth, accountId, isCurrent)
        await sync()
      }
    },

    async inspectPreviewBots(
      auth: SyncAuth,
      accountId: AccountId,
      ids: readonly BotId[],
      isCurrent: () => boolean
    ) {
      const result = parseBotHostInspection(
        await send.sync_enrolled(auth, accountId, { inspect_bot_ids: ids }, isCurrent)
      )
      if (
        result.bots.length !== ids.length ||
        result.bots.some(
          (entry, index) =>
            entry.bot_id !== ids[index] || (entry.bot && entry.bot.bot_id !== entry.bot_id)
        )
      ) {
        throw new Error('Bot inspection did not match the requested Preview bot IDs')
      }
      return result.bots
    }
  }
}
