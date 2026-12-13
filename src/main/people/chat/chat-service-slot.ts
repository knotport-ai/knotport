// Host-process slots exposing active desktop `ChatService` and `PeopleService` to local runtime
// RPC methods (such as `bots.list`, `bots.roster`, and `bots.delegate`).
import type { BotDirectorySync } from '../../bots/shared-groups/bot-directory-sync'
import type { Bot } from '../../../shared/bot-types'
import { BotIdSchema, type BotId } from '../../../shared/conversations/chat-view'
import { settleWithinMs } from '../../startup/quit/quit-teardown-deadline'
import type { PeopleService } from '../people-service'
import type { WithSyncAuth } from '../people-account-ops'
import type { ChatService } from './chat-service'

let activeChatService: ChatService | null = null
let wakePrimaryBotRuns: ((accountId: string) => void) | undefined
let activePeopleService: PeopleService | null = null
type PeopleAccountRefresh = { refresh(): Promise<void>; withdraw(): WithSyncAuth }
let activePeopleAccountRefresh: PeopleAccountRefresh | undefined
let activeBotDirectory: BotDirectorySync | null = null
type PreviewBotEnrollment = {
  enrolledRoutes?: () => Promise<readonly { botId: BotId; enrollmentId: string }[]>
  record: (bot: Bot, admit: boolean) => Promise<void>
  admit: (bot: Bot) => Promise<void>
  retire: (botId: BotId) => Promise<void>
  retireDeleted?: (botId: BotId) => Promise<void>
}
let activePreviewBotEnrollment: PreviewBotEnrollment | undefined

export function installActiveChatService(
  service: ChatService | null,
  wake?: (accountId: string) => void
): void {
  activeChatService = service
  wakePrimaryBotRuns = service ? wake : undefined
}

export function getActiveChatService(): ChatService | null {
  return activeChatService
}

export function wakeActivePrimaryBotRuns(accountId: string): void {
  wakePrimaryBotRuns?.(accountId)
}

export function installActivePeopleService(
  service: PeopleService | null,
  accountRefresh?: PeopleAccountRefresh
): void {
  if (service) {
    activePeopleAccountRefresh?.withdraw()
  }
  activePeopleService = service
  activePeopleAccountRefresh = service ? accountRefresh : undefined
}

export function refreshActivePeopleAccount(): void {
  if (activePeopleAccountRefresh) {
    void activePeopleAccountRefresh.refresh()
  } else {
    activePeopleService?.accountChanged()
  }
}

export function getActivePeopleService(): PeopleService | null {
  return activePeopleService
}

export function installActiveBotDirectory(
  service: BotDirectorySync | null,
  preview?: PreviewBotEnrollment
): void {
  activeBotDirectory = service
  activePreviewBotEnrollment = preview
}

export const getActivePreviewBotEnrollment = (): PreviewBotEnrollment | undefined =>
  activePreviewBotEnrollment

export async function retireDeletedCanonicalBot(botId: string): Promise<void> {
  await activePreviewBotEnrollment?.retireDeleted?.(BotIdSchema.parse(botId))
}

export function activeBotDirectorySignedIn(): void {
  void activeBotDirectory?.onSignedIn()
}

export async function prepareActiveBotDirectorySwitch(targetAccountId: string): Promise<void> {
  await activeBotDirectory?.prepareSwitch(targetAccountId)
}

export async function leaveActivePeopleServices(nextAccountId?: string): Promise<void> {
  const endingSession = activePeopleAccountRefresh?.withdraw()
  const releasingBots = activeBotDirectory
    ?.deactivate(nextAccountId, endingSession)
    .catch(() => undefined)
  await settleWithinMs(
    Promise.all([releasingBots, activePeopleService?.leave(endingSession)]),
    2_000
  )
}
