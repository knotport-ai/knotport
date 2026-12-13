// What making a bot from a shared link or a built-in template uses of the runtime: its bots, the review
// the owner opened, and the normal automation create for each schedule, turned off.
import { botsRootFolder, localBotHomeFilesystem } from '../../../bots/bot-home'
import type { BotShareCreateDeps } from '../../../bots/sharing/bot-share-create'
import type { BotTemplateCreateDeps } from '../../../bots/bot-template-create'
import { isBotSingleSession } from '../../../../shared/bots/chief-of-staff-policy'
import { getContextAdapterRuntime } from '../../../context-adapters/context-adapter-runtime'
import type { KnotportRuntimeService } from '../../knotport-runtime'

export function botShareCreateDeps(
  runtime: KnotportRuntimeService,
  remoteOffer = false
): BotShareCreateDeps & Pick<BotTemplateCreateDeps, 'setDefaultConnectorReadPermissions'> {
  return {
    bots: runtime.bots,
    filesystem: localBotHomeFilesystem,
    botsRoot: () => botsRootFolder(),
    reviewed: async (reviewId) => (await runtime.botShares()).reviewed(reviewId),
    setDefaultConnectorReadPermissions: (botId, connectorIds) => {
      const indexDb = getContextAdapterRuntime().indexDb
      for (const connectorId of connectorIds) {
        indexDb.setBotPermission(botId, connectorId, 'read')
      }
    },
    createPausedSchedule: async (bot, schedule) => {
      await runtime.createAutomation(
        {
          name: schedule.name,
          prompt: schedule.prompt,
          agentId: bot.agent,
          bot: {
            botId: bot.id,
            runsIn: isBotSingleSession(bot) ? 'chat' : 'new',
            resultsTo: 'chat'
          },
          rrule: schedule.rrule,
          dtstart: Date.now(),
          ...(schedule.timezone ? { timezone: schedule.timezone, timezoneExplicit: true } : {}),
          enabled: false
        },
        undefined,
        undefined,
        remoteOffer ? bot.id : undefined
      )
    }
  }
}
