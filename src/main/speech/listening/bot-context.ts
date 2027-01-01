import { realpath } from 'node:fs/promises'
import type { Bot } from '../../../shared/bot-types'
import { botOfHomeWorkspace } from '../../../shared/bots/bot-homes'
import { isBackgroundSharedBotSession } from '../../../shared/bots/bot-group'
import { withTimeout } from '../../../shared/concurrency/promise-timeout-fallback'
import { isNativeChatSkillForAgent } from '../../../shared/native-chat/input/commands/native-chat-skill-visibility'
import { readBotActiveWork } from '../../bots/bot-active-work-read'
import { localBotHomeFilesystem, sandboxBotHome } from '../../bots/bot-home'
import { botItemsOfPeople } from '../../bots/bot-item-access'
import { readBotOwnSkills } from '../../bots/bot-own-skills'
import { botSessionHarnessProfile } from '../../bots/bot-harness-profile'
import { botCodeWork } from '../../../shared/bots/bot-code-work'
import { botSessionAgent, botSessionPreamble } from '../../bots/bot-preamble'
import { mergeBotEffectiveSkillRepoIds } from '../../bots/bot-project-runtime-env'
import { readBotRecentChats } from '../../bots/bot-recent-chats'
import { linkedSkillListing } from '../../bots/bot-skill-projects'
import { readRawBotToolsSnapshot } from '../../bots/bot-tools-snapshot'
import { createBotTurnAudience } from '../../bots/bot-turn-audience'
import { readBotMemoryTopics, type BotMemoryTopics } from '../../bots/bot-turn-given'
import { BOT_WORK_NOTE_TIMEOUT_MS } from '../../bots/bot-work-record'
import { mcpServerEntriesForLaunch } from '../../mcp-servers/mcp-host-list-launch'
import { botMcpLaunchPolicy } from '../../mcp-servers/session-mcp-launch'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import { readAgentSessionRecordStore } from '../../runtime/orchestration/addressing/session-lineage/structured-session-lineage'
import { discoverSkills } from '../../skills/discovery/skill-native-discovery'

export type ListeningBotContext = {
  botId?: string
  provider?: string
  agent?: string
  snapshot: string
  topics: BotMemoryTopics
  brief?: string
}

// Use discovery only. Normal session launch also links skills and grants tool access.
async function installedSkills(runtime: KnotportRuntimeService, bot: Bot, home: string) {
  const store = runtime.requireStore()
  const [own, projects, discovered] = await Promise.all([
    readBotOwnSkills(home).catch(() => null),
    linkedSkillListing(mergeBotEffectiveSkillRepoIds(bot, store), store.getRepos()).catch(() => []),
    runtime
      .resolveSkillDiscoveryProviderRoots({ kind: 'native-host' })
      .then((providerRootOverrides) => discoverSkills({ cwd: home, providerRootOverrides }))
      .catch(() => null)
  ])
  const index = new Map<string, string>()
  for (const skill of [
    ...(own?.skills ?? []),
    ...projects.flatMap((project) => project.skills),
    ...(discovered?.skills.filter((entry) =>
      isNativeChatSkillForAgent(bot.agent, entry, discovered)
    ) ?? [])
  ]) {
    if (!index.has(skill.name)) {
      index.set(skill.name, skill.description?.slice(0, 180) ?? '')
    }
  }
  return [...index].map(([name, description]) => ({ name, description }))
}

// The raw reader never migrates credentials. Only names cross the evaluation boundary.
async function toolNames(bot: Bot, home: string) {
  const policy = botMcpLaunchPolicy(bot)
  const [own, host] = await Promise.all([
    readRawBotToolsSnapshot(home).catch(() => null),
    policy.allowHostList
      ? mcpServerEntriesForLaunch(
          bot.agent,
          { key: null },
          undefined,
          readRawBotToolsSnapshot
        ).catch(() => null)
      : null
  ])
  const names = new Set(own?.servers.map(({ name }) => name))
  for (const { server } of host?.entries ?? []) {
    if (!policy.takes || policy.takes(server.name)) {
      names.add(server.name)
    }
  }
  return [...names]
}

// Never follow a note or memory directory symlink outside the registered Bot home.
const notes = {
  statFile: localBotHomeFilesystem.statFile,
  async readText(path: string) {
    return (await realpath(path).catch(() => null)) === path
      ? localBotHomeFilesystem.readText(path)
      : null
  },
  async listNames(path: string) {
    return (await realpath(path).catch(() => null)) === path
      ? localBotHomeFilesystem.listNames(path)
      : []
  }
}

/** Refreshable private owner snapshot. The renderer supplies only the existing chat id. */
export async function readListeningBotContext(
  runtime: KnotportRuntimeService,
  sessionId: string
): Promise<ListeningBotContext> {
  const chat = readAgentSessionRecordStore()?.getRecord(sessionId)
  const owner = botOfHomeWorkspace(runtime.bots.list(), chat?.location.workspaceId)
  if (
    !chat ||
    !owner ||
    owner.paused ||
    chat.location.executionHostId !== 'local' ||
    chat.location.wslDistro !== null ||
    isBackgroundSharedBotSession(sessionId) ||
    createBotTurnAudience(runtime)(sessionId).kind !== 'owner'
  ) {
    throw new Error('Listening requires a local owner chat')
  }
  const folder = runtime.requireStore().getFolderWorkspace?.(owner.folderWorkspaceId)
  const home =
    folder?.folderPath &&
    !folder.isArchived &&
    !folder.connectionId &&
    (!folder.executionHostId || folder.executionHostId === owner.hostId) &&
    (await sandboxBotHome(owner, folder.folderPath))
  if (!home) {
    throw new Error('Listening Bot home unavailable')
  }
  const bot = { ...owner, agent: botSessionAgent(owner.agent, chat.provider) }
  let priorities = ''
  const [preamble, topics, skills, tools, work, chats] = await Promise.all([
    botSessionPreamble(
      [bot],
      {
        workspaceId: chat.location.workspaceId,
        sessionId,
        launchDirectory: home,
        provider: chat.provider,
        trustContext: { isOwner: true, isSharedGroup: false, isExternalPeer: false },
        harnessProfile: botSessionHarnessProfile(),
        codeWork: botCodeWork(owner, runtime.requireStore().getSettings?.())
      },
      notes,
      (_, files) => {
        priorities = [
          bot.name,
          'SOUL.md',
          files.soul?.slice(0, 360),
          'MEMORY.md',
          files.memory?.slice(0, 260)
        ]
          .filter(Boolean)
          .join('\n')
      }
    ),
    readBotMemoryTopics(notes, home),
    withTimeout(installedSkills(runtime, bot, home), BOT_WORK_NOTE_TIMEOUT_MS, []),
    withTimeout(toolNames(bot, home), BOT_WORK_NOTE_TIMEOUT_MS, []),
    withTimeout(
      readBotActiveWork(runtime, bot.id, { items: botItemsOfPeople(null), workers: true }, 'fresh'),
      BOT_WORK_NOTE_TIMEOUT_MS,
      null
    ),
    withTimeout(readBotRecentChats(runtime, bot.id, sessionId), BOT_WORK_NOTE_TIMEOUT_MS, null)
  ])
  if (!preamble) {
    throw new Error('Listening Bot context unavailable')
  }
  return {
    botId: owner.id,
    provider: chat.provider,
    agent: owner.agent,
    brief: [
      priorities,
      JSON.stringify({
        skills: skills
          .slice(0, 6)
          .map((skill) => [skill.name.slice(0, 48), skill.description.slice(0, 28)]),
        tools: tools.slice(0, 6).map((name) => name.slice(0, 48))
      }),
      work?.text.split('\n').slice(1).join('\n').slice(0, 600),
      chats?.text.slice(0, 200)
    ]
      .filter(Boolean)
      .join('\n'),
    snapshot: [preamble, JSON.stringify({ skills, tools }), work?.text, chats?.text]
      .filter(Boolean)
      .join('\n\n'),
    topics
  }
}

// Preserve the environment cache identity while replacing the bounded owner
// snapshot. A change during a read schedules another read before dispatch.
export function watchListeningContext(
  runtime: KnotportRuntimeService,
  id: string,
  host: ListeningBotContext,
  changed: () => void,
  revoke: () => void
) {
  let dirty = false
  let stopped = false
  let reading: Promise<void> | undefined
  function valid(): boolean {
    const chat = readAgentSessionRecordStore()?.getRecord(id)
    const owner = botOfHomeWorkspace(runtime.bots.list(), chat?.location.workspaceId)
    return (
      !!owner &&
      chat?.location.executionHostId === 'local' &&
      chat.location.wslDistro === null &&
      !isBackgroundSharedBotSession(id) &&
      !owner.paused &&
      owner.id === host.botId &&
      owner.agent === host.agent &&
      chat?.provider === host.provider &&
      createBotTurnAudience(runtime)(id).kind === 'owner'
    )
  }
  async function refresh(): Promise<void> {
    if (stopped || !valid()) {
      if (!stopped) {
        revoke()
      }
      throw new Error('Listening owner unavailable')
    }
    if (reading) {
      return reading
    }
    if (!dirty) {
      return
    }
    reading = (async () => {
      while (dirty && !stopped) {
        dirty = false
        const snapshot = await readListeningBotContext(runtime, id)
        if (stopped) {
          return
        }
        if (!valid() || snapshot.botId !== host.botId || snapshot.provider !== host.provider) {
          revoke()
          return
        }
        Object.assign(host, snapshot)
      }
    })()
      .catch((error) => {
        dirty = true
        throw error
      })
      .finally(() => {
        reading = undefined
      })
    return reading
  }
  const off = runtime.onClientEvent(
    (event) => {
      if (
        event.type !== 'botsChanged' ||
        (host.botId && event.botIds && !event.botIds.includes(host.botId))
      ) {
        return
      }
      dirty = true
      changed()
      void refresh().catch(() => undefined)
    },
    { consumesTerminalSideEffects: false }
  )
  return {
    refresh,
    dispose() {
      stopped = true
      off()
    }
  }
}
