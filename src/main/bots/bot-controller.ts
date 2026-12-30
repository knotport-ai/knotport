import { BotShareNameChanges } from './bot-share-name-changes'
import {
  type BotAllocationCheckpoint,
  type BotEdit,
  type BotStore,
  persistBotStore,
  requireBotStore,
  requireStoredBot,
  storedBotOf
} from './bot-controller-store'
// The bots on this computer, each homed in a folder workspace of the hidden Bots project group.
import { BOT_IMPORT_REPLY_FILE } from '../../shared/bots/bot-import'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import type { Bot } from '../../shared/bot-types'
import { isRemovedDemoBotPresetId } from '../../shared/bots/default-bots'
import { botFolderName } from '../../shared/bots/bot-folder-name'
import { assertBotNameFree, freeBotName } from './bot-free-name'
import { areHostBotsEnabled, assertHostBotsEnabled } from './bot-team-policy'
import { type BotRosterEntry, botRosterFields, soulSpecialty } from '../../shared/bot-roster'
import {
  applyBotUpdates,
  type BotCreateParams,
  type BotDeleteParams
} from '../../shared/rpc-contract/bots-params'

import { botOfferCreation } from './bot-offer-creation'
import { defaultBotCreation } from './default-bot-creation'
import { assertBotOwnsHome, botHomeFolder, writeBotHome } from './bot-home'
import { type BotSlackIcons, botSlackIconsOf } from './bot-slack-icon-store'
import { editsBotGrants } from '../context-adapters/connector-grants'
import { BotMemoryLedgerStore } from './memory/ledger-store'
import { stampBotLinkOwners } from '../../shared/bot-link-owners'
import {
  botForManualPicture,
  readBotAvatarDrawing,
  readBotAvatarPng,
  readBotHomePicture,
  writeBotAvatarImage
} from './bot-avatar-revision'
import { allocateBotHome, makeBotsHome } from './bot-home-workspace'
import { newBotRecord } from './bot-new-record'

import { botHome, withBotHome, type BotHomeOf } from '../../shared/bots/bot-home-of'

/** Where a new bot came from, kept on its record. */
export type BotOrigin = Partial<Pick<Bot, 'sharedFrom' | 'templateId'>>

import type { BotControllerDependencies } from './bot-controller-dependencies'
export type { BotControllerDependencies } from './bot-controller-dependencies'
export class BotController {
  // One change at a time: two creates must never write the same home folder.
  private tail: Promise<unknown> = Promise.resolve()

  /** Each bot's append-only memory ledger store (`memory/ledger.jsonl`). */
  readonly memory: BotMemoryLedgerStore
  /** The bots' generated faces drawn as Slack icons, kept in Knotport's app data. */
  readonly slackIcons: BotSlackIcons

  /** Fires when a teammate Home's title changes (bot-share-name-changes.ts). */
  readonly shareNames = new BotShareNameChanges()

  /** Makes the default bots this profile has not had yet (default-bot-creation.ts). */
  readonly defaults: ReturnType<typeof defaultBotCreation>

  constructor(private readonly deps: BotControllerDependencies) {
    this.memory = new BotMemoryLedgerStore()
    this.slackIcons = botSlackIconsOf(this, deps, (work) => this.serialize(work))
    this.defaults = defaultBotCreation(
      deps,
      (work) => this.serialize(work),
      (store, bot, home) =>
        this.deleteStoredBot(store, bot, home !== null, false, home ?? undefined)
    )
  }

  /** Off, bots take no conversations or runs, and nothing creates or opens one; their homes stay. */
  enabled(): boolean {
    return areHostBotsEnabled(this.deps.getStore()?.getSettings())
  }

  assertEnabled(): void {
    assertHostBotsEnabled(this.deps.getStore()?.getSettings())
  }

  list(): Bot[] {
    return this.deps.getStore()?.getBots?.() ?? []
  }

  /** The list with what a client needs to draw it as this host's own sidebar does; while its default
   *  bots are on the way, an empty list offers no first-bot card. */
  listing() {
    return {
      bots: this.list(),
      botsEnabled: this.enabled(),
      hideBotCreatedWorkspaces: this.deps.getStore()?.getUI?.().hideBotCreatedWorkspaces !== false,
      defaultBotsPending: this.defaults.status() === 'pending'
    }
  }

  /** Each bot with what it is for, read from its SOUL.md now, so an edit shows at once. */
  async roster(): Promise<BotRosterEntry[]> {
    const soul = (bot: Bot) =>
      this.deps.filesystem.readText(join(botHomeFolder(bot, this.deps.botsRoot()), 'SOUL.md'))
    return Promise.all(
      this.list().map(async (bot) => ({
        ...botRosterFields(bot),
        specialty: soulSpecialty(await soul(bot))
      }))
    )
  }

  /** `origin`: made from a link (with its sharer's SOUL.md) or a built-in template; its first turn runs
   *  first-run rules like any new bot's. */
  create(input: BotCreateParams, origin?: BotOrigin): Promise<Bot> {
    return this.serialize(async () => {
      const store = requireBotStore(this.deps.getStore())
      const bot = await this.makeBot(store, input, origin)
      store.saveBot(bot)
      await persistBotStore(store)
      this.deps.notifyBotsWritten(true)
      return bot
    })
  }

  readonly offers = botOfferCreation({
    queue: (work) => this.serialize(() => work(requireBotStore(this.deps.getStore()))),
    makeBot: (store, input, origin, checkpoint) => this.makeBot(store, input, origin, checkpoint),
    deleteBot: (botId) => this.delete({ botId, deleteFolder: true }, true),
    notify: () => this.deps.notifyBotsWritten(true)
  })
  readonly createFromOffer = this.offers.local

  /** The new bot with its home written, not yet saved; run inside the queue. */
  private async makeBot(
    store: BotStore,
    input: BotCreateParams,
    origin: BotOrigin = {},
    checkpoint?: BotAllocationCheckpoint
  ): Promise<Bot> {
    this.deps.connectorGrants?.beforeNewBot?.()
    if (
      isRemovedDemoBotPresetId(input.seed?.templateId) ||
      isRemovedDemoBotPresetId(origin.templateId)
    ) {
      throw new Error('This bot template is no longer available.')
    }
    const name = freeBotName(store.getBotsIncludingPending?.() ?? store.getBots(), input.name)
    const draft = { ...newBotRecord({ ...input, name }, Date.now()), ...origin }
    const bot = { ...draft, ...(await allocateBotHome(this.deps, store, draft, input, checkpoint)) }
    const reply = input.importFrom?.reply?.trim()
    if (reply) {
      // The old bot's own words: read as data by the import, never sent as a turn.
      const home = botHomeFolder(bot, this.deps.botsRoot())
      await this.deps.filesystem.makeDirectory(join(home, 'import'))
      await this.deps.filesystem.writeText(join(home, BOT_IMPORT_REPLY_FILE), `${reply}\n`)
    }
    return bot
  }

  /** A hidden home for a bot group, made as a bot's is: `<bots root>/group-<slug>` in Bots. */
  createGroupHome(name: string, agent: Bot['agent']) {
    return this.serialize(() =>
      makeBotsHome(
        this.deps,
        requireBotStore(this.deps.getStore()),
        `group-${botFolderName(name)}`,
        name,
        agent
      )
    )
  }

  /** A function reads the bot as saved, inside the queue, so a concurrent edit is not lost. */
  update(botId: string, edit: BotEdit): Promise<Bot> {
    return this.serialize(async () => {
      const store = requireBotStore(this.deps.getStore())
      const home = await readBotHomePicture(this.deps, requireStoredBot(store, botId))
      const updates = typeof edit === 'function' ? edit(home.bot) : edit
      if (updates === null) {
        return home.bot
      }
      const pictureChoice = updates.avatar !== undefined
      const bot = pictureChoice
        ? botForManualPicture(this.deps, home, () => store.getFolderWorkspaces())
        : home.bot
      if (updates.name !== undefined) {
        assertBotNameFree(store.getBotsIncludingPending?.() ?? store.getBots(), updates.name, botId)
      }
      const updated: Bot = { ...applyBotUpdates(bot, updates), updatedAt: Date.now() }
      if (updates.projectGitHubIssueRepo && updated.projectGitHubIssueRepo) {
        // Selecting access again must not revive a capability from an earlier selection.
        updated.projectGitHubIssueRepo = {
          ...updated.projectGitHubIssueRepo,
          grantId: randomUUID()
        }
      }
      // Any picture choice counts, even one that sets the same value again. Every other edit keeps the
      // highest revision seen, so rewriting bot.json from a record that lost it can't lower it.
      if (pictureChoice) {
        updated.avatarRevision = (bot.avatarRevision ?? 0) + 1
      }
      const next = stampBotLinkOwners(bot, updated, () => this.deps.accountUserId?.() ?? null)
      if (home.known || pictureChoice) {
        await writeBotHome(this.deps.filesystem, botHomeFolder(next, this.deps.botsRoot()), next)
      }
      if (next.name !== bot.name) {
        store.updateFolderWorkspace(bot.folderWorkspaceId, { name: next.name })
      }
      if (editsBotGrants(updates)) {
        this.deps.connectorGrants?.edited(bot, next)
      }
      store.saveBot(next)
      if (
        updates.projectGitHubIssueRepo !== undefined ||
        bot.projectGitHubIssueRepo !== next.projectGitHubIssueRepo
      ) {
        await persistBotStore(store)
      }
      this.shareNames.saved(bot, next)
      this.deps.notifyBotsWritten(next.name !== bot.name)
      if (next.agent !== bot.agent) {
        this.deps.botAgentChanged?.(next)
      }
      return next
    })
  }

  /** Not a user edit: the grant table changed, so the record's copy for older clients follows it. */
  refreshGrantFields(botId: string): Promise<void> {
    return this.serialize(async () => {
      const bot = this.list().find((entry) => entry.id === botId)
      const next = bot && this.deps.connectorGrants?.shown(bot)
      if (next && next !== bot) {
        requireBotStore(this.deps.getStore()).saveBot(next)
        this.deps.notifyBotsWritten(false)
      }
    })
  }

  /** A square PNG of at least Slack's 512 px becomes the bot's picture, kept in its home with the
   *  moving drawing it is a still of, if any. */
  setAvatarImage(botId: string, png: Uint8Array, svg?: string): Promise<Bot> {
    return this.serialize(async () => {
      const store = requireBotStore(this.deps.getStore())
      const bot = requireStoredBot(store, botId)
      const next = await writeBotAvatarImage(this.deps, bot, { png, svg }, store)
      store.saveBot(next)
      this.deps.notifyBotsWritten(false)
      return next
    })
  }

  /** The uploaded picture's PNG; null when the bot shows its generated face. */
  async readAvatarImage(botId: string): Promise<Buffer | null> {
    return readBotAvatarPng(this.deps, storedBotOf(this.deps.getStore(), botId))
  }

  /** The moving drawing of the uploaded picture; null when it is a plain picture. */
  async readAvatarDrawing(botId: string): Promise<string | null> {
    return readBotAvatarDrawing(this.deps, storedBotOf(this.deps.getStore(), botId))
  }

  /** Not a user edit: the Chat module names which session is that person's Home Chat. Throws
   *  bot_not_shared, writing nothing, once a teammate's share is gone. */
  setHome(botId: string, of: BotHomeOf, sessionId: string, replaced?: string): Promise<Bot> {
    return this.serialize(async () => {
      const store = requireBotStore(this.deps.getStore())
      const bot = requireStoredBot(store, botId)
      if (replaced !== undefined && botHome(bot, of) !== replaced) {
        throw new Error('bot_home_changed')
      }
      const now = Date.now()
      const next: Bot = { ...bot, ...withBotHome(bot, of, sessionId), updatedAt: now }
      if (replaced !== undefined && replaced !== sessionId) {
        next.formerHomes = [
          { sessionId: replaced, replacedAt: now, ...(of === 'owner' ? {} : of) },
          ...(bot.formerHomes ?? []).filter((home) => home.sessionId !== replaced)
        ]
      }
      store.saveBot(next)
      // Recovery must find the same Home when its kickoff outlived a lost reply or restart.
      if (replaced !== undefined || (bot.remoteOfferKickoff && bot.firstRun)) {
        await persistBotStore(store).catch((error: unknown) => {
          store.saveBot(bot)
          throw error
        })
      }
      this.shareNames.saved(bot, next)
      this.deps.notifyBotsWritten(false)
      return next
    })
  }

  /** Its owner's first turn in its Chat is handled, so first-run rules end; a no-op for a bot not in them. */
  endFirstRun(botId: string, sessionId: string): Promise<void> {
    return this.serialize(async () => {
      const store = requireBotStore(this.deps.getStore())
      const bot = store.getBots().find((entry) => entry.id === botId)
      if (bot?.firstRun && bot.chatSessionId === sessionId) {
        const { firstRun: _done, remoteOfferKickoff: _remoteOfferKickoff, ...rest } = bot
        store.saveBot({ ...rest, updatedAt: Date.now() })
        this.deps.notifyBotsWritten(false)
      }
    })
  }

  delete(
    { botId, deleteFolder }: BotDeleteParams,
    includePending = false
  ): Promise<{ deleted: boolean }> {
    return this.serialize(async () => {
      const store = requireBotStore(this.deps.getStore())
      const bot = requireStoredBot(store, botId, includePending)
      return this.deleteStoredBot(store, bot, deleteFolder === true, includePending)
    })
  }

  /** The shared deletion lifecycle. Its caller already owns the bot write queue. */
  private async deleteStoredBot(
    store: BotStore,
    bot: Bot,
    deleteFolder: boolean,
    includePending: boolean,
    folderPath = botHomeFolder(bot, this.deps.botsRoot())
  ): Promise<{ deleted: boolean }> {
    const botId = bot.id
    if (deleteFolder) {
      await assertBotOwnsHome(this.deps.filesystem, folderPath, botId)
    }
    // First, so none starts a run in a workspace being torn down; a failure leaves the bot to retry.
    await this.deps.deleteBotAutomations(botId)
    // Before its workspace goes, so its group turns freeze and a room it anchored moves.
    await this.deps.leaveBotGroups?.(botId)
    // Missing after a by-hand removal or an earlier failed delete; either way, go on.
    const workspaces = store.getFolderWorkspaces()
    const workspace =
      workspaces.find((entry) => entry.id === bot.folderWorkspaceId) ??
      (includePending && bot.folderWorkspaceId === bot.id
        ? workspaces.find((entry) => !entry.connectionId && entry.folderPath === folderPath)
        : undefined)
    if (workspace) {
      // Stops the workspace's processes, which could otherwise hold the folder open.
      await this.deps.deleteFolderWorkspace(workspace.id)
    }
    if (deleteFolder) {
      // Before the record goes, so a failed removal can be retried.
      await this.deps.filesystem.removeTree(folderPath)
    }
    store.removeBot(bot)
    await persistBotStore(store)
    await this.deps.forgetBot?.(bot.id)
    this.deps.notifyBotsWritten(true)
    return { deleted: true }
  }

  /** Runs `work` while no bot can be changed, paused, deleted or given another Home Chat, so what it checks
   *  about a bot still holds when it writes. `work` changes no bot itself: that would wait for its own end. */
  serialize<T>(work: () => Promise<T>): Promise<T> {
    const run = this.tail.then(work, work)
    this.tail = run.catch(() => undefined)
    return run
  }
}
