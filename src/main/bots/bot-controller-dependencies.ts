import type { Bot } from '../../shared/bot-types'
import type { RuntimeStore } from '../runtime/construction/runtime-store-contract'
import type { BotHomeFilesystem } from './bot-home'
import type { BotsHomeCreateInput } from './bot-home-workspace'
import type { FolderWorkspace } from '../../shared/folder-workspaces/folder-workspace-types'

export type BotControllerDependencies = {
  getStore: () => RuntimeStore | null
  /** A bot record was saved or removed; `catalogChanged` when its home workspace was added, renamed
   *  or removed with it, which the project catalog also announces. */
  notifyBotsWritten: (catalogChanged: boolean) => void
  /** The project-group controller's own create, so path checks match any folder workspace's. */
  createFolderWorkspace: (input: BotsHomeCreateInput) => Promise<FolderWorkspace>
  /** Ends the work held in the workspace (terminals, agent status) before it is forgotten. */
  deleteFolderWorkspace: (folderWorkspaceId: string) => Promise<unknown>
  /** Removes the automations that run as the bot, as their own delete does. */
  deleteBotAutomations: (botId: string) => Promise<void>
  /** Saved on another agent: its automations that follow it record that agent. */
  botAgentChanged?: (bot: Bot) => void
  /** Takes the bot out of every group room, as removing it from each would. */
  leaveBotGroups?: (botId: string) => Promise<void>
  botsRoot: () => string
  /** App-owned folder for the bots' drawn Slack icons, outside their homes. */
  slackIconsRoot: () => string
  filesystem: BotHomeFilesystem
  /** The Knotport account signed in now, recorded on the links a bot gets. */
  accountUserId?: () => string | null
  /** Drops what this host keeps for a bot outside its record (its Look around), once it is deleted;
   *  the delete answers after it, so teammates' devices are ended by then. */
  forgetBot?: (botId: string) => Promise<void>
  /** The host's connector grant table, which holds what a bot's Google and MCP fields only show. */
  connectorGrants?: {
    /** A bot is about to be made: whatever tells the bots before it apart must be on the table. */
    beforeNewBot?: () => void
    /** The owner changed those fields: write the table before the record is saved. */
    edited: (before: Bot, after: Bot) => void
    /** The record with those fields as the table has them; the same object when nothing differs. */
    shown: (bot: Bot) => Bot
  }
  /** Initializes read-only Unified Context Layer connector permissions for built-in Chief-of-Staff bots. */
  setDefaultConnectorReadPermissions?: (
    botId: string,
    connectorIds: readonly string[]
  ) => Promise<void> | void
}
