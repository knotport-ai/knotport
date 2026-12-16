import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeTestBot } from '../../../shared/bots/bot.test-fixture'
import { DEFAULT_CHIEF_OF_STAFF_CONFIG } from '../../../shared/bots/chief-of-staff-policy'
import { BOT_MEMORY_SEED } from '../../bots/bot-home'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import {
  MAX_OWNER_MEMORY_CHARS,
  readSuperagentOwnerMemory,
  resolvePrivateCopilotBot,
  resolvePrivateCopilotEvaluationModel
} from './private-copilot-superagent'

describe('private-copilot-superagent — model inheritance & bounded owner MEMORY.md', () => {
  const tempDirs: string[] = []
  afterEach(() => {
    for (const dir of tempDirs) {
      rmSync(dir, { recursive: true, force: true })
    }
    tempDirs.length = 0
    vi.restoreAllMocks()
  })

  it('prefers conversation preferredBotId, then active Superagent, then first active local bot', () => {
    const regular = makeTestBot({ id: 'bot-regular', name: 'Helper', agent: 'codex' })
    const superagent = makeTestBot({
      id: 'bot-super',
      name: 'Superagent',
      agent: 'antigravity',
      chiefOfStaff: DEFAULT_CHIEF_OF_STAFF_CONFIG
    })
    const pausedSuper = makeTestBot({
      id: 'bot-super-paused',
      name: 'Paused Super',
      paused: true,
      chiefOfStaff: DEFAULT_CHIEF_OF_STAFF_CONFIG
    })

    expect(resolvePrivateCopilotBot([regular, superagent])?.id).toBe('bot-super')
    expect(resolvePrivateCopilotBot([regular, superagent], 'bot-regular')?.id).toBe('bot-regular')
    expect(resolvePrivateCopilotBot([pausedSuper, regular])?.id).toBe('bot-regular')
    expect(resolvePrivateCopilotBot([pausedSuper])).toBeNull()
  })

  it('inherits Superagent signed-in model and refuses when no signed-in provider is available', async () => {
    const superagent = makeTestBot({
      id: 'bot-super',
      name: 'Superagent',
      agent: 'codex',
      launch: { model: 'gpt-5.6-sol' },
      chiefOfStaff: DEFAULT_CHIEF_OF_STAFF_CONFIG
    })
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal runtime stub for provider resolver test
    const fakeRuntime = {} as KnotportRuntimeService
    const resolveProvider = vi
      .fn()
      .mockResolvedValueOnce({ agent: 'codex', launch: { model: 'gpt-5.6-sol' } })
      .mockResolvedValueOnce(null)

    const minimalSettings = {
      workspaceDir: '',
      nestWorkspaces: false,
      refreshLocalBaseRefOnWorktreeCreate: false,
      branchPrefix: 'none' as const,
      branchPrefixCustom: ''
    }
    const resolved = await resolvePrivateCopilotEvaluationModel({
      runtime: fakeRuntime,
      settings: minimalSettings,
      bots: [superagent],
      resolveProvider
    })
    expect(resolved?.agentId).toBe('codex')
    expect(resolveProvider).toHaveBeenCalledWith(fakeRuntime, expect.anything(), superagent)

    // Unsigned-in provider -> returns null (never invokes unsigned-in model)
    const refused = await resolvePrivateCopilotEvaluationModel({
      runtime: fakeRuntime,
      settings: minimalSettings,
      bots: [superagent],
      resolveProvider
    })
    expect(refused).toBeNull()
  })

  it('reads bounded read-only Superagent MEMORY.md, skips default seed, and blocks symlinks outside home', async () => {
    const homeDir = mkdtempSync(join(tmpdir(), 'superagent-mem-'))
    const outsideDir = mkdtempSync(join(tmpdir(), 'outside-secret-'))
    tempDirs.push(homeDir, outsideDir)

    const superagent = makeTestBot({
      id: 'bot-super',
      folderWorkspaceId: 'fw-super',
      chiefOfStaff: DEFAULT_CHIEF_OF_STAFF_CONFIG
    })
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal runtime stub for MEMORY.md reader test
    const fakeRuntime = {
      requireStore: () => ({
        getFolderWorkspace: (id: string) =>
          id === 'fw-super' ? { id, folderPath: homeDir, isArchived: false } : undefined
      })
    } as unknown as KnotportRuntimeService

    const resolveBotHome = async (_bot: { folder: string }, registered: string) => registered

    // Unchanged seed returns null
    writeFileSync(join(homeDir, 'MEMORY.md'), BOT_MEMORY_SEED, 'utf8')
    expect(
      await readSuperagentOwnerMemory({
        runtime: fakeRuntime,
        bots: [superagent],
        resolveBotHome
      })
    ).toBeNull()

    // Real owner memory is returned and strictly capped at MAX_OWNER_MEMORY_CHARS
    const longNote = `Project Atlas Q4 rollout checklist.\n${'x'.repeat(MAX_OWNER_MEMORY_CHARS + 500)}`
    writeFileSync(join(homeDir, 'MEMORY.md'), longNote, 'utf8')
    const excerpt = await readSuperagentOwnerMemory({
      runtime: fakeRuntime,
      bots: [superagent],
      resolveBotHome
    })
    expect(excerpt).toContain('Project Atlas Q4 rollout checklist.')
    expect(excerpt!.length).toBeLessThanOrEqual(MAX_OWNER_MEMORY_CHARS)

    // Symlink escaping the Bot home is refused cleanly
    const secretFile = join(outsideDir, 'secret.txt')
    writeFileSync(secretFile, 'TOP SECRET', 'utf8')
    rmSync(join(homeDir, 'MEMORY.md'))
    symlinkSync(secretFile, join(homeDir, 'MEMORY.md'))
    expect(
      await readSuperagentOwnerMemory({
        runtime: fakeRuntime,
        bots: [superagent],
        resolveBotHome
      })
    ).toBeNull()
  })
})
