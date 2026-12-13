import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { COMMAND_SPECS } from '../../../cli/specs'
import { HANDLER_GROUPS } from '../../../cli/dispatch/handler-group-manifest'
import type { Bot } from '../../../shared/bot-types'
import { botTemplate } from '../../../shared/bots/bot-templates'
import { DEFAULT_CHIEF_OF_STAFF_CONFIG } from '../../../shared/bots/chief-of-staff-policy'
import { assertBotAllowsMultiChat } from './single-session-guard'
import {
  BOT_HEARTBEAT_FILE,
  CHIEF_OF_STAFF_DEFAULT_NAME,
  CHIEF_OF_STAFF_HEARTBEAT_MD,
  CHIEF_OF_STAFF_TEMPLATE_ID
} from '../../../shared/bots/chief-of-staff-template'
import { CONTEXT_CONNECTOR_IDS } from '../../../shared/context-adapters/types'
import { RPC_PARAMS_BY_METHOD } from '../../../shared/rpc-contract/rpc-params-catalog.generated'
import { ContextIndexDb } from '../../context-adapters/context-index-db'
import { COS_METHODS } from '../../runtime/rpc/methods/chief-of-staff'
import { ALL_RPC_METHODS } from '../../runtime/rpc/methods/rpc-method-registry'
import { buildBotPreamble } from '../bot-preamble'
import { botSessionInstructions } from '../bot-session-instructions'
import { createBotFromTemplate } from '../bot-template-create'
import type { BotHomeFilesystem } from '../bot-home'

function createMemoryFs(initial: Record<string, string> = {}): {
  files: Map<string, string>
  fs: BotHomeFilesystem
} {
  const files = new Map<string, string>(Object.entries(initial))
  const fs: BotHomeFilesystem = {
    readText: async (path) => files.get(path) ?? null,
    readBytes: async () => null,
    listNames: async () => [],
    statFile: async () => null,
    writeBytes: async () => {},
    replaceBytes: async () => {},
    writeText: async (path, text) => {
      files.set(path, text)
      return true
    },
    replaceText: async (path, _expected, text) => {
      files.set(path, text)
      return true
    },
    reserveDirectory: async () => true,
    makeDirectory: async () => {},
    removeTree: async () => {}
  }
  return { files, fs }
}

describe('chief-of-staff (Tomorrow) template creation', () => {
  const dbs: ContextIndexDb[] = []

  afterEach(() => {
    for (const db of dbs.splice(0)) {
      db.close()
    }
  })

  it('configures chiefOfStaff defaults, writes HEARTBEAT.md, and sets read-only connector permissions', async () => {
    const template = botTemplate(CHIEF_OF_STAFF_TEMPLATE_ID)
    expect(template).not.toBeNull()
    expect(template!.name).toBe(CHIEF_OF_STAFF_DEFAULT_NAME)

    const { files, fs } = createMemoryFs()
    const indexDb = new ContextIndexDb(':memory:')
    dbs.push(indexDb)

    const createdBots: Bot[] = []
    const createPausedSchedule = vi.fn(async () => {})

    const bot = await createBotFromTemplate(
      {
        bots: {
          create: async (params, origin) => {
            const made: Bot = {
              id: 'bot-tomorrow-1',
              name: params.name,
              hostId: 'local',
              folder: 'tomorrow',
              folderWorkspaceId: 'fw-tomorrow',
              agent: params.agent ?? 'claude',
              avatar: null,
              paused: false,
              notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
              members: [],
              slack: null,
              linear: null,
              github: null,
              chatSessionId: null,
              chiefOfStaff: params.chiefOfStaff,
              templateId: origin?.templateId,
              createdAt: 1_000,
              updatedAt: 1_000
            }
            createdBots.push(made)
            return made
          },
          delete: async () => ({ deleted: true })
        },
        filesystem: fs,
        botsRoot: () => '/bots',
        createPausedSchedule,
        setDefaultConnectorReadPermissions: (botId, connectorIds) => {
          for (const connectorId of connectorIds) {
            indexDb.setBotPermission(botId, connectorId, 'read')
          }
        }
      },
      {
        name: CHIEF_OF_STAFF_DEFAULT_NAME,
        fromTemplate: { id: CHIEF_OF_STAFF_TEMPLATE_ID, skills: ['status-brief'] }
      }
    )

    expect(createdBots).toHaveLength(1)
    expect(bot.templateId).toBe(CHIEF_OF_STAFF_TEMPLATE_ID)
    expect(bot.chiefOfStaff).toEqual(DEFAULT_CHIEF_OF_STAFF_CONFIG)
    expect(bot.chiefOfStaff?.singleSession).toBe(false)
    expect(() => assertBotAllowsMultiChat(bot, 'extra')).not.toThrow()
    expect(() => assertBotAllowsMultiChat(bot, 'reset')).not.toThrow()
    // Even legacy persisted Tomorrow records carrying singleSession: true allow multi-chat.
    const legacyTomorrow = {
      ...bot,
      chiefOfStaff: { ...DEFAULT_CHIEF_OF_STAFF_CONFIG, singleSession: true }
    }
    expect(() => assertBotAllowsMultiChat(legacyTomorrow, 'extra')).not.toThrow()
    expect(() => assertBotAllowsMultiChat(legacyTomorrow, 'reset')).not.toThrow()
    expect(files.get(`/bots/tomorrow/${BOT_HEARTBEAT_FILE}`)).toBe(CHIEF_OF_STAFF_HEARTBEAT_MD)
    expect(createPausedSchedule).toHaveBeenCalledTimes(1)

    // Default Unified Context Layer permissions are strictly read-only across all connectors.
    for (const connectorId of CONTEXT_CONNECTOR_IDS) {
      expect(indexDb.getBotPermission(bot.id, connectorId)).toBe('read')
    }
  })
})

describe('HEARTBEAT.md and Chief-of-Staff prompt assembly', () => {
  it('injects fenced HEARTBEAT.md and knotport cos reference only for owner-trusted Chief-of-Staff turns', () => {
    const ownerPrompt = buildBotPreamble({
      name: 'Tomorrow',
      agent: 'claude',
      soul: '# Tomorrow\nExecutive Chief of Staff.',
      memory: '- Owner prefers concise bullet points.',
      heartbeat: CHIEF_OF_STAFF_HEARTBEAT_MD,
      chiefOfStaff: DEFAULT_CHIEF_OF_STAFF_CONFIG,
      trustContext: { isOwner: true }
    })

    expect(ownerPrompt).toContain('## Chief of Staff')
    expect(ownerPrompt).toContain('cos overview')
    expect(ownerPrompt).toContain('cos delegate')
    expect(ownerPrompt).toContain('## HEARTBEAT.md')
    expect(ownerPrompt).toContain('standing proactive checklist notes')
    expect(ownerPrompt).not.toContain('do not try to open extra side chats')

    // Non-owner / shared group / webhook turns MUST NOT receive Chief-of-Staff tools.
    const nonOwnerPrompt = buildBotPreamble({
      name: 'Tomorrow',
      agent: 'claude',
      soul: '# Tomorrow',
      memory: '',
      heartbeat: CHIEF_OF_STAFF_HEARTBEAT_MD,
      chiefOfStaff: DEFAULT_CHIEF_OF_STAFF_CONFIG,
      trustContext: { isOwner: true, isSharedGroup: true }
    })
    expect(nonOwnerPrompt).not.toContain('## Chief of Staff')
    expect(nonOwnerPrompt).not.toContain('cos overview')

    // Standard bots without chiefOfStaff MUST NOT receive Chief-of-Staff tools.
    const standardPrompt = buildBotPreamble({
      name: 'DevBot',
      agent: 'claude',
      soul: '# DevBot',
      memory: '',
      trustContext: { isOwner: true }
    })
    expect(standardPrompt).not.toContain('## Chief of Staff')
    expect(standardPrompt).not.toContain('## HEARTBEAT.md')
  })

  it('derives owner vs non-owner trust in botSessionInstructions from session metadata', async () => {
    const { fs } = createMemoryFs({
      '/bots/tomorrow/SOUL.md': '# Tomorrow',
      '/bots/tomorrow/MEMORY.md': '# Memory',
      '/bots/tomorrow/HEARTBEAT.md': CHIEF_OF_STAFF_HEARTBEAT_MD
    })
    const bot = {
      id: 'cos-1',
      name: 'Tomorrow',
      agent: 'claude' as const,
      folderWorkspaceId: 'fw-tomorrow',
      chiefOfStaff: DEFAULT_CHIEF_OF_STAFF_CONFIG
    }
    const turnCtx = {
      launched: vi.fn(),
      linkedSkillsLaunched: vi.fn()
    }

    const ownerInstructions = await botSessionInstructions(
      turnCtx,
      [bot],
      {
        sessionId: 'knotport_session_id:owner-home',
        provider: 'claude',
        location: { workspaceId: 'folder:fw-tomorrow' },
        providerHandleChain: [],
        instructionsEachStart: true,
        actsFor: [{ kind: 'owner' }]
      },
      '/bots/tomorrow',
      null,
      fs
    )
    expect(ownerInstructions).toContain('## Chief of Staff')
    expect(ownerInstructions).toContain('## HEARTBEAT.md')

    // Topic chats created via New chat also receive full Chief-of-Staff instructions for owner turns.
    const topicChatInstructions = await botSessionInstructions(
      turnCtx,
      [bot],
      {
        sessionId: 'knotport_session_id:owner-topic-chat-2',
        provider: 'claude',
        location: { workspaceId: 'folder:fw-tomorrow' },
        providerHandleChain: [],
        instructionsEachStart: true,
        actsFor: [{ kind: 'owner' }]
      },
      '/bots/tomorrow',
      null,
      fs
    )
    expect(topicChatInstructions).toContain('## Chief of Staff')
    expect(topicChatInstructions).toContain('## HEARTBEAT.md')
    expect(topicChatInstructions).not.toContain('do not try to open extra side chats')

    const peerInstructions = await botSessionInstructions(
      turnCtx,
      [bot],
      {
        sessionId: 'knotport_session_id:peer-thread',
        provider: 'claude',
        location: { workspaceId: 'folder:fw-tomorrow' },
        providerHandleChain: [],
        instructionsEachStart: true,
        actsFor: [{ kind: 'person' }]
      },
      '/bots/tomorrow',
      null,
      fs
    )
    expect(peerInstructions).not.toContain('## Chief of Staff')
  })
})

describe('CLI command registration and RPC catalog consistency', () => {
  const expectedCosMethods = [
    'cos.overview',
    'cos.items',
    'cos.sessions',
    'cos.activity',
    'cos.connectors',
    'cos.delegate',
    'cos.delegations',
    'cos.watermark'
  ] as const

  const expectedCliCommands = [
    'cos overview',
    'cos items',
    'cos sessions',
    'cos activity',
    'cos connectors',
    'cos delegate',
    'cos delegations',
    'cos watermark'
  ] as const

  it('registers all cos RPC methods in COS_METHODS, ALL_RPC_METHODS, RPC_PARAMS_CATALOG, and refused teammate table', () => {
    const cosMethodNames = COS_METHODS.map((m) => m.name)
    const allRpcNames = new Set(ALL_RPC_METHODS.map((m) => m.name))
    const teammateClasses = JSON.parse(
      readFileSync(
        join(process.cwd(), 'src/main/runtime/rpc/callers/teammate-method-classes.json'),
        'utf8'
      )
    ) as { refused: string[] }
    const refusedSet = new Set(teammateClasses.refused)

    for (const methodName of expectedCosMethods) {
      expect(cosMethodNames).toContain(methodName)
      expect(allRpcNames.has(methodName)).toBe(true)
      expect(methodName in RPC_PARAMS_BY_METHOD).toBe(true)
      expect(refusedSet.has(methodName)).toBe(true)
    }
  })

  it('registers all knotport cos CLI specs and handlers', () => {
    const specKeys = new Set(COMMAND_SPECS.map((spec) => spec.path.join(' ')))
    const handlerKeys = new Set(HANDLER_GROUPS.flatMap((group) => group.keys))

    for (const cmd of expectedCliCommands) {
      expect(specKeys.has(cmd)).toBe(true)
      expect(handlerKeys.has(cmd)).toBe(true)
    }
  })
})
