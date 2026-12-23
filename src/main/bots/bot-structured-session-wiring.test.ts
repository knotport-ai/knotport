import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AgentJournalMessageItem } from '../../shared/agent-session/journal/agent-session-journal-types'
import type { Bot } from '../../shared/bot-types'
import { DEFAULT_CHIEF_OF_STAFF_CONFIG } from '../../shared/bots/chief-of-staff-policy'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import { BOT_HARNESS_PROFILE_ENV } from './bot-harness-profile'
import { botRulesSections } from './bot-preamble'
import type { BotSessionWiringDeps } from './bot-session-wiring-deps'
import { botStructuredSessionWiring } from './bot-structured-session-wiring'
import { botSessionRepoContext } from './repo-context/bot-session-repo-context'

let root = ''
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'knotport-bot-wiring-')))
  vi.stubEnv(BOT_HARNESS_PROFILE_ENV, '')
  vi.stubEnv('CLAUDE_CONFIG_DIR', join(root, 'claude'))
})
afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(root, { recursive: true, force: true })
})

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the wiring reads only these fields of a bot when it starts or plans a turn.
const superagent = {
  id: 'b1',
  name: 'Superagent',
  agent: 'claude',
  folderWorkspaceId: 'home',
  chiefOfStaff: DEFAULT_CHIEF_OF_STAFF_CONFIG
} as unknown as Bot

function wiringDeps(overrides: Partial<BotSessionWiringDeps>): BotSessionWiringDeps {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: launch instructions and checkout reads use no other dependency.
  return {
    store: () => ({ getBots: () => [superagent], getRepos: () => [] }),
    bots: { memory: { version: () => 0 } },
    ...overrides
  } as unknown as BotSessionWiringDeps
}

function launch(deps: BotSessionWiringDeps, model: string) {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: launch instructions read only these fields of the record.
  const record = {
    sessionId: 's1',
    provider: 'claude',
    options: { model },
    location: { workspaceId: folderWorkspaceKey('home') },
    providerHandleChain: []
  } as unknown as Parameters<
    ReturnType<typeof botStructuredSessionWiring>['resolveSessionInstructions']
  >[0]
  return botStructuredSessionWiring(deps).resolveSessionInstructions(record, root, null, false)
}

it("launches a chat with the rules its own model's saved listing calls for", async () => {
  const liveModelCatalog = vi.fn(() => ({
    agent: 'claude',
    origin: 'probe' as const,
    fetchedAt: Date.UTC(2026, 11, 18),
    models: [
      { id: 'opus', efforts: [{ value: 'low' }, { value: 'high' }] },
      { id: 'haiku', efforts: [] }
    ]
  }))
  const guided = botRulesSections('claude', 'guided').rules
  const frontier = botRulesSections('claude', 'frontier-native').rules

  const opus = await launch(wiringDeps({ liveModelCatalog }), 'opus')
  expect(liveModelCatalog).toHaveBeenCalledWith('claude')
  expect(opus).toContain(frontier)
  expect(opus).not.toContain(guided)
  expect(await launch(wiringDeps({ liveModelCatalog }), 'haiku')).toContain(guided)
  // Nothing listed yet: the fuller guidance stands.
  expect(await launch(wiringDeps({}), 'opus')).toContain(guided)
})

it("tells a turn of the owner's checkouts only in their own chat, on their own words", async () => {
  const path = join(root, 'app')
  mkdirSync(path)
  execFileSync('git', ['init', '--quiet', '--initial-branch', 'gateway/relay', path])
  writeFileSync(join(path, 'draft.txt'), 'draft\n')
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a checkout read uses only a project's id, name and path.
  const store = (() => ({
    getRepos: () => [{ id: 'r1', displayName: 'app', path }]
  })) as unknown as BotSessionWiringDeps['store']
  const read = (ownerOnly: boolean, typedBy?: AgentJournalMessageItem['typedBy']) =>
    botSessionRepoContext({ store, ownerOnlyChat: () => ownerOnly }, () => superagent)('b1', 's1', {
      kind: 'message',
      role: 'user',
      blocks: [{ type: 'text', text: 'merge main' }],
      ...(typedBy ? { typedBy } : {})
    })

  expect(await read(true)).toContain('on gateway/relay, 1 uncommitted')
  expect(await read(false)).toBeNull()
  expect(await read(true, { by: 'device', deviceId: 'd1' })).toBeNull()
  expect(await read(true, { by: 'device', deviceId: 'd1', own: true })).toContain('gateway/relay')
})
