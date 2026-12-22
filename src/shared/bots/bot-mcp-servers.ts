// Which of the host's MCP servers a bot takes, by name, and what turning one on or off leaves it with.
import type { Bot } from '../bot-types'

export type BotMcpServerFields = Pick<
  Bot,
  'hostMcpServers' | 'allowedMcpServers' | 'blockedMcpServers'
>

/** `some`: only the listed ones. `all`: every one, now and later, but those turned off for this bot. */
export type BotMcpServers =
  | { kind: 'off' }
  | { kind: 'all'; except: readonly string[] }
  | { kind: 'some'; servers: readonly string[] }

export function botMcpServers(bot: BotMcpServerFields): BotMcpServers {
  if (Array.isArray(bot.allowedMcpServers)) {
    const servers = bot.allowedMcpServers.map((name) => name.trim()).filter(Boolean)
    return servers.length > 0 ? { kind: 'some', servers } : { kind: 'off' }
  }
  return bot.hostMcpServers === true
    ? { kind: 'all', except: bot.blockedMcpServers ?? [] }
    : { kind: 'off' }
}

export function takesMcpServer(servers: BotMcpServers, name: string): boolean {
  switch (servers.kind) {
    case 'off':
      return false
    case 'all':
      return !servers.except.includes(name)
    case 'some':
      return servers.servers.includes(name)
  }
}

export const botTakesMcpServer = (bot: BotMcpServerFields, name: string): boolean =>
  takesMcpServer(botMcpServers(bot), name)

const NONE = {
  hostMcpServers: undefined,
  allowedMcpServers: undefined,
  blockedMcpServers: undefined
} as const satisfies BotMcpServerFields

/** The bot's fields with every server on or off. */
export const withEveryMcpServer = (on: boolean): BotMcpServerFields =>
  on ? { ...NONE, hostMcpServers: true } : NONE

/** The bot's fields once one server is on or off for it, leaving the others as they are: a bot that takes
 *  every server still takes one added later. */
export function withMcpServer(
  bot: BotMcpServerFields,
  name: string,
  on: boolean
): BotMcpServerFields {
  const servers = botMcpServers(bot)
  if (servers.kind === 'all') {
    const others = servers.except.filter((other) => other !== name)
    const except = on ? others : [...others, name]
    return {
      ...NONE,
      hostMcpServers: true,
      blockedMcpServers: except.length > 0 ? except : undefined
    }
  }
  const others = (servers.kind === 'some' ? servers.servers : []).filter((other) => other !== name)
  const next = on ? [...others, name] : others
  return { ...NONE, allowedMcpServers: next.length > 0 ? next : undefined }
}
