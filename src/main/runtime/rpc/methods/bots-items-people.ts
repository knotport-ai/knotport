import type { BotItemsPeopleScope } from '../../../../shared/bots/bot-item-schema'
import { BotItemError } from '../../../bots/bot-item-error'
import { isActivePeopleBotMember } from '../../../bots/shared-groups/shared-bot-approval-access'
import {
  getActiveChatService,
  getActivePeopleService
} from '../../../people/chat/chat-service-slot'
import type { RpcContext } from '../core'
import type { BotItemRecord } from '../../../bots/bot-items-schema'

export function peopleItemsAccess(
  context: RpcContext,
  scope: BotItemsPeopleScope,
  botId: string | undefined
) {
  const chat = getActiveChatService()
  const people = getActivePeopleService()
  const session = people?.currentAccountSession()
  const assertCurrent = () => {
    if (
      context.caller?.kind !== 'desktop' ||
      (context.callerScope !== undefined && context.callerScope.kind !== 'owner') ||
      !botId ||
      !chat ||
      !people ||
      session?.account !== scope.accountId ||
      getActiveChatService() !== chat ||
      getActivePeopleService() !== people ||
      people.currentAccountSession() !== session ||
      !isActivePeopleBotMember(chat.snapshot(), scope.accountId, scope.conversationId, botId)
    ) {
      throw new BotItemError('not_found', 'The People conversation is unavailable.')
    }
  }
  assertCurrent()
  const { botItems } = context.runtime
  return {
    store: botItems.people.store(scope),
    assertCurrent,
    changed: (items: readonly BotItemRecord[]) => botItems.people.changed(scope, items)
  }
}
