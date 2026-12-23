import { createHash } from 'node:crypto'
import { join } from 'node:path'
import type { Bot } from '../../shared/bot-types'
import { BOT_SHARED_SETUP_FILE } from '../../shared/bots/bot-shared-from'
import {
  BOT_HEARTBEAT_FILE,
  CHIEF_OF_STAFF_DEFAULT_NAME,
  CHIEF_OF_STAFF_DELEGATE_ALL_SOUL_MD,
  CHIEF_OF_STAFF_HEARTBEAT_MD,
  CHIEF_OF_STAFF_LEGACY_NAME,
  CHIEF_OF_STAFF_PREVIOUS_HEARTBEAT_MD,
  CHIEF_OF_STAFF_PREVIOUS_SOUL_MD,
  CHIEF_OF_STAFF_SOUL_MD,
  CHIEF_OF_STAFF_TEMPLATE_ID
} from '../../shared/bots/chief-of-staff-template'
import { isRemovedDemoBotPresetId, SUPERAGENT_DEFAULT_ID } from '../../shared/bots/default-bots'
import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host/execution-host'
import type { BotControllerDependencies } from './bot-controller'
import { persistBotStore, type BotStore } from './bot-controller-store'
import { botNameTaken } from './bot-free-name'
import { generatedBotHomeFiles, sandboxBotHome } from './bot-home'

type MigrationDeps = Pick<BotControllerDependencies, 'filesystem'>

async function ownedHome(
  deps: MigrationDeps,
  bot: Bot,
  registeredPath?: string
): Promise<string | null> {
  const home = await sandboxBotHome(bot, registeredPath)
  if (!home) {
    return null
  }
  const identity = await deps.filesystem.readText(join(home, 'bot.json'))
  try {
    const record: unknown = identity === null ? null : JSON.parse(identity)
    return record && typeof record === 'object' && 'id' in record && record.id === bot.id
      ? home
      : null
  } catch {
    return null
  }
}

async function updateStockSuperagent(
  { filesystem }: MigrationDeps,
  store: BotStore,
  bot: Bot,
  home: string,
  bots: readonly Bot[]
): Promise<void> {
  const rename =
    bot.name === CHIEF_OF_STAFF_LEGACY_NAME &&
    !botNameTaken(bots, CHIEF_OF_STAFF_DEFAULT_NAME, bot.id)
  const next: Bot = {
    ...bot,
    defaultPresetId: SUPERAGENT_DEFAULT_ID,
    name: rename ? CHIEF_OF_STAFF_DEFAULT_NAME : bot.name
  }
  if (rename) {
    const oldFiles = generatedBotHomeFiles(bot)
    const newFiles = generatedBotHomeFiles(next)
    for (const [index, file] of oldFiles.entries()) {
      const replacement = newFiles[index]
      if (replacement && replacement.text !== file.text) {
        await filesystem.replaceText(join(home, file.path), file.text, replacement.text)
      }
    }
    await filesystem.replaceText(
      join(home, 'SOUL.md'),
      CHIEF_OF_STAFF_PREVIOUS_SOUL_MD,
      CHIEF_OF_STAFF_SOUL_MD
    )
    await filesystem.replaceText(
      join(home, BOT_HEARTBEAT_FILE),
      CHIEF_OF_STAFF_PREVIOUS_HEARTBEAT_MD,
      CHIEF_OF_STAFF_HEARTBEAT_MD
    )
    if (
      store.getFolderWorkspaces().find(({ id }) => id === bot.folderWorkspaceId)?.name === bot.name
    ) {
      store.updateFolderWorkspace(bot.folderWorkspaceId, { name: next.name })
    }
  }
  store.saveBot(next)
}

/** Moves a stock SOUL.md to the current rules; one its owner or the bot edited is left alone. */
async function updateStockSuperagentSoul(
  deps: MigrationDeps,
  bot: Bot,
  registeredPath: string | undefined
): Promise<void> {
  const home = registeredPath ? await ownedHome(deps, bot, registeredPath) : null
  if (!home) {
    return
  }
  const path = join(home, 'SOUL.md')
  const soul = await deps.filesystem.readText(path)
  // A home starts under the bot's name at the time, and a rename leaves that heading.
  const heading = soul?.match(/^# [^\n]+/)?.[0]
  if (!soul || !heading) {
    return
  }
  const stock = (text: string) => text.replace(/^# [^\n]+/, () => heading)
  if (soul === stock(CHIEF_OF_STAFF_DELEGATE_ALL_SOUL_MD)) {
    await deps.filesystem.replaceText(path, soul, stock(CHIEF_OF_STAFF_SOUL_MD))
  }
}

// These were the complete stock SOUL.md files before starter provenance was persisted.
const LEGACY_DEMO_BOTS = [
  {
    id: 'ask-anything',
    folder: /^ask-me-anything(?:-(?:[2-9]|[1-9]\d+))?$/,
    soulSha256: ['d33973a0b1819c034ab56ec11c3b09e1f15f10cb6ca917b1506de16ca1f5359a']
  },
  {
    id: 'remember-anything',
    folder: /^remember-anything(?:-(?:[2-9]|[1-9]\d+))?$/,
    soulSha256: [
      '986d5312e27ed7e612396be1aed10a5f60689c0d3521054ed2d844c9d2095e5d',
      '2eeefa4ca046313edbc09e5139bee4565fb17c2ad37556f8494706587b71a5de'
    ]
  }
] satisfies readonly { id: Bot['defaultPresetId']; folder: RegExp; soulSha256: readonly string[] }[]

type DeleteDemoBot = (store: BotStore, bot: Bot, ownedHome: string | null) => Promise<unknown>

function localOwnBot(bot: Bot): boolean {
  return bot.hostId === LOCAL_EXECUTION_HOST_ID && !bot.sharedFrom && !bot.importedFrom
}

/** Runs inside the bot write queue, including the controller's regular deletion lifecycle. */
export async function migrateDefaultBotRecords(
  deps: MigrationDeps,
  store: BotStore,
  seen: readonly string[],
  deleteDemoBot: DeleteDemoBot
): Promise<void> {
  const bots = store.getBots()
  const primary = bots.filter(
    (bot) =>
      localOwnBot(bot) &&
      !bot.defaultPresetId &&
      !bot.firstRun &&
      bot.templateId === CHIEF_OF_STAFF_TEMPLATE_ID &&
      (bot.lookAround?.on === false || bot.folder === 'tomorrow')
  )
  if (
    seen.includes(SUPERAGENT_DEFAULT_ID) &&
    primary.length === 1 &&
    !bots.some((bot) => bot.defaultPresetId === SUPERAGENT_DEFAULT_ID)
  ) {
    const bot = primary[0]!
    const registered = store.getFolderWorkspaces().find(({ id }) => id === bot.folderWorkspaceId)
    const home = registered ? await ownedHome(deps, bot, registered.folderPath) : null
    if (
      home &&
      (await deps.filesystem.readText(join(home, BOT_SHARED_SETUP_FILE))) === null &&
      (bot.lookAround?.on === false ||
        (await deps.filesystem.readText(join(home, 'SOUL.md'))) === CHIEF_OF_STAFF_PREVIOUS_SOUL_MD)
    ) {
      await updateStockSuperagent(deps, store, bot, home, store.getBotsIncludingPending?.() ?? bots)
      await persistBotStore(store)
    }
  }
  for (const bot of bots) {
    if (!localOwnBot(bot)) {
      continue
    }
    const registered = store.getFolderWorkspaces().find(({ id }) => id === bot.folderWorkspaceId)
    if (
      bot.defaultPresetId === SUPERAGENT_DEFAULT_ID ||
      bot.templateId === CHIEF_OF_STAFF_TEMPLATE_ID
    ) {
      await updateStockSuperagentSoul(deps, bot, registered?.folderPath)
      continue
    }
    if (isRemovedDemoBotPresetId(bot.defaultPresetId) || isRemovedDemoBotPresetId(bot.templateId)) {
      await deleteDemoBot(store, bot, await ownedHome(deps, bot, registered?.folderPath))
      continue
    }
    // A seed flag could record a name collision. Require the original allocation and stock rules
    // on a verified home, along with the creation settings that distinguished an automatic seed.
    if (!registered || bot.firstRun || bot.templateId || bot.lookAround?.on !== false) {
      continue
    }
    const preset = LEGACY_DEMO_BOTS.find(
      ({ id, folder }) => seen.includes(id) && folder.test(bot.folder)
    )
    if (!preset) {
      continue
    }
    const home = await ownedHome(deps, bot, registered.folderPath)
    const soul = home && (await deps.filesystem.readText(join(home, 'SOUL.md')))
    if (
      home &&
      soul &&
      preset.soulSha256.includes(createHash('sha256').update(soul).digest('hex'))
    ) {
      const verified: Bot = { ...bot, defaultPresetId: preset.id }
      // A failure after removing the workspace can retry by bot identity without that workspace.
      store.saveBot(verified)
      await persistBotStore(store)
      await deleteDemoBot(store, verified, home)
    }
  }
}
