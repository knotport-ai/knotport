import { createHash } from 'node:crypto'
import { join } from 'node:path'
import type { BotItemsPeopleScope } from '../../shared/bots/bot-item-schema'
import { ConversationIdSchema } from '../../shared/conversations/chat-view'
import { getProfileUserDataPath } from '../knotport-profiles/profile-storage-paths'
import { getActiveChatService } from '../people/chat/chat-service-slot'
import { BotItemOwnerWatch } from './bot-item-owed-mail'
import type { BotItemRecord } from './bot-items-schema'
import type { BotsDbWorkerClient } from './db-worker/bots-db-worker-client'
import { isActivePeopleBotMember } from './shared-groups/shared-bot-approval-access'

export type { BotItemsPeopleScope } from '../../shared/bots/bot-item-schema'

export function botItemsPeopleStoreFile(profilePath: string, scope: BotItemsPeopleScope): string {
  const digest = createHash('sha256')
    .update(JSON.stringify([scope.accountId, scope.conversationId]))
    .digest('hex')
  return join(profilePath, `bot-items-people-${digest}.sqlite`)
}

export class BotItemsPeopleHost {
  readonly ownerWatch = new BotItemOwnerWatch()

  constructor(private readonly db: Pick<BotsDbWorkerClient, 'items'>) {}

  store(scope: BotItemsPeopleScope) {
    return this.db.items(botItemsPeopleStoreFile(getProfileUserDataPath(), scope))
  }

  changed(
    scope: BotItemsPeopleScope,
    items: readonly Pick<BotItemRecord, 'uid' | 'ownerBotId'>[]
  ): void {
    this.ownerWatch.notify(items)
    const chat = getActiveChatService()
    const snapshot = chat?.snapshot()
    if (
      snapshot &&
      items.some(({ ownerBotId }) =>
        isActivePeopleBotMember(snapshot, scope.accountId, scope.conversationId, ownerBotId)
      )
    ) {
      chat?.notifyBotRegistrationChanged(ConversationIdSchema.parse(scope.conversationId))
    }
  }
}
