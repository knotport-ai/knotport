// Making the default bots (`DEFAULT_BOTS`): each at most once per profile, inside the bots queue, its id
// saved in the same flush as its record so a deleted one stays gone.
import { join } from 'node:path'
import { BOT_DEFAULT_PERMISSION_MODE, type Bot, type BotAgent } from '../../shared/bot-types'
import { LOOK_AROUND_DEFAULTS } from '../../shared/bots/bot-look-around'
import { isBotsEnabled } from '../../shared/bots-switch'
import { isChiefOfStaffBot } from '../../shared/bots/chief-of-staff-policy'
import { BOT_HEARTBEAT_FILE } from '../../shared/bots/chief-of-staff-template'
import { DEFAULT_BOTS, type DefaultBot } from '../../shared/bots/default-bots'
import { CONTEXT_CONNECTOR_IDS } from '../../shared/context-adapters/types'
import type { RuntimeStore } from '../runtime/construction/runtime-store-contract'
import type { BotControllerDependencies } from './bot-controller'
import { persistBotStore, requireBotStore, type BotStore } from './bot-controller-store'
import { botNameTaken } from './bot-free-name'
import { botHomeFolder } from './bot-home'
import { allocateBotHome } from './bot-home-workspace'
import { newBotRecord } from './bot-new-record'
import { migrateDefaultBotRecords } from './default-bot-migration'

export type DefaultBotPlan = { bot: DefaultBot; agent: BotAgent }

/** `pending` while a try is out, or one starts by itself when onboarding closes or bots are turned
 *  on; `stalled` once the last try gave up; `none` when this profile is owed none here. */
export type DefaultBotsStatus = 'none' | 'pending' | 'stalled'

type SeededStore = BotStore &
  Required<Pick<RuntimeStore, 'getDefaultBotsSeeded' | 'markDefaultBotSeeded'>>

function requireSeededStore(store: BotStore): asserts store is SeededStore {
  if (!store.getDefaultBotsSeeded || !store.markDefaultBotSeeded) {
    throw new Error('runtime_unavailable')
  }
}

export function defaultBotCreation(
  deps: Pick<
    BotControllerDependencies,
    | 'getStore'
    | 'notifyBotsWritten'
    | 'botsRoot'
    | 'filesystem'
    | 'createFolderWorkspace'
    | 'setDefaultConnectorReadPermissions'
  >,
  /** Runs `work` in the bots queue. */
  serialize: <T>(work: () => Promise<T>) => Promise<T>,
  deleteDemoBot: (store: BotStore, bot: Bot, ownedHome: string | null) => Promise<unknown>
) {
  /** `seen` once this profile has had it; `name-taken` when a matching bot was already here. */
  const ensure = (plan: DefaultBotPlan) =>
    serialize(async (): Promise<'made' | 'seen' | 'name-taken'> => {
      const store = requireBotStore(deps.getStore())
      requireSeededStore(store)
      if (store.getDefaultBotsSeeded().includes(plan.bot.id)) {
        return 'seen'
      }
      const existingBots = store.getBotsIncludingPending?.() ?? store.getBots()
      const alreadyExists =
        botNameTaken(existingBots, plan.bot.name, null) ||
        (plan.bot.chiefOfStaff?.enabled === true &&
          existingBots.some((bot) => isChiefOfStaffBot(bot)))
      if (alreadyExists) {
        store.markDefaultBotSeeded(plan.bot.id)
        await persistBotStore(store)
        return 'name-taken'
      }
      const input = {
        name: plan.bot.name,
        agent: plan.agent,
        permissionMode: BOT_DEFAULT_PERMISSION_MODE,
        ...(plan.bot.chiefOfStaff ? { chiefOfStaff: plan.bot.chiefOfStaff } : {})
      }
      // Ready as made: no first-run interview to rewrite its SOUL.md, and no Look around unasked.
      const { firstRun: _none, ...draft } = {
        ...newBotRecord(input, Date.now()),
        defaultPresetId: plan.bot.id,
        ...(plan.bot.originTemplateId ? { templateId: plan.bot.originTemplateId } : {}),
        lookAround: { ...LOOK_AROUND_DEFAULTS, on: false }
      }
      const home = await allocateBotHome(deps, store, draft, input, undefined, plan.bot.soul)
      const bot = { ...draft, ...home }
      if (plan.bot.heartbeat) {
        await deps.filesystem.writeText(
          join(botHomeFolder(bot, deps.botsRoot()), BOT_HEARTBEAT_FILE),
          plan.bot.heartbeat,
          { exclusive: true }
        )
      }
      store.saveBot(bot)
      store.markDefaultBotSeeded(plan.bot.id)
      await persistBotStore(store)
      if (plan.bot.defaultReadConnectors && deps.setDefaultConnectorReadPermissions) {
        try {
          await deps.setDefaultConnectorReadPermissions(bot.id, CONTEXT_CONNECTOR_IDS)
        } catch (error) {
          console.warn('[bots] default connector read permissions could not be initialized', error)
        }
      }
      deps.notifyBotsWritten(true)
      return 'made'
    })
  // Null on a host that never makes them (a server); else the tries out now.
  let tries: number | null = null

  const status = (): DefaultBotsStatus => {
    const store = deps.getStore()
    const seen = store?.getDefaultBotsSeeded?.() ?? []
    if (
      tries === null ||
      !store ||
      (tries === 0 && DEFAULT_BOTS.every((bot) => seen.includes(bot.id)))
    ) {
      return 'none'
    }
    const triggerAhead =
      typeof store.getOnboarding?.().closedAt !== 'number' || !isBotsEnabled(store.getSettings())
    return tries > 0 || triggerAhead ? 'pending' : 'stalled'
  }

  /** Counts `work`, a try at making the missing ones, while it runs. */
  const attempt = async (work: () => Promise<void>): Promise<void> => {
    tries = (tries ?? 0) + 1
    try {
      await work()
    } finally {
      tries -= 1
    }
  }
  const migrate = () =>
    serialize(async () => {
      const store = requireBotStore(deps.getStore())
      requireSeededStore(store)
      await migrateDefaultBotRecords(deps, store, store.getDefaultBotsSeeded(), deleteDemoBot)
    })
  return { ensure, migrate, status, attempt }
}
