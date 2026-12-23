// Whether a turn hears of its owner's checkouts: local paths and branches are the owner's, so they go
// only to a chat no one else asks in, on words typed on this account's own devices.
import type { AgentJournalMessageItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import type { Bot } from '../../../shared/bot-types'
import { isChiefOfStaffBot } from '../../../shared/bots/chief-of-staff-policy'
import { mergeBotEffectiveSkillRepoIds } from '../bot-project-runtime-env'
import type { BotSessionWiringDeps } from '../bot-session-wiring-deps'
import { typedOnAnotherDevice } from '../bot-typed-in-knotport'
import { readBotRepoContext } from './bot-repo-context'

export function botSessionRepoContext(
  deps: Pick<BotSessionWiringDeps, 'store' | 'ownerOnlyChat'>,
  botById: (botId: string) => Bot | undefined
) {
  return async (
    botId: string,
    sessionId: string,
    message: AgentJournalMessageItem
  ): Promise<string | null> => {
    const bot = botById(botId)
    if (!bot || !deps.ownerOnlyChat?.(sessionId) || typedOnAnotherDevice({ body: message })) {
      return null
    }
    const store = deps.store()
    return readBotRepoContext({
      repos: store.getRepos(),
      message: message.blocks
        .flatMap((block) => (block.type === 'text' ? [block.text] : []))
        .join('\n'),
      linkedRepoIds: mergeBotEffectiveSkillRepoIds(bot, store),
      everyRepo: isChiefOfStaffBot(bot)
    })
  }
}
