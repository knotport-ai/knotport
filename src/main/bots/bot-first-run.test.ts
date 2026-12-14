import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import type { AgentJournalRenderItem } from '../../shared/agent-session/journal/agent-session-journal-types'
import { starterSoul } from '../../shared/bot-soul'
import type { Bot } from '../../shared/bot-types'
import { getDiskBaselineSignature } from '../../shared/file-write/disk-baseline-signature'
import type { FolderWorkspace } from '../../shared/folder-workspaces/folder-workspace-types'
import { writeLocalTextFileWithDiskPrecondition } from '../filesystem/local-file-io/local-disk-write-precondition'
import type { RuntimeStore } from '../runtime/construction/runtime-store-contract'
import { BotController } from './bot-controller'
import { localBotHomeFilesystem, writeBotHome } from './bot-home'
import { BOT_FIRST_RUN_RULES } from './bot-preamble'
import { ownerOpened } from './bot-turn-rows'

it('handles natural first tasks in English and Chinese without persisting either task as a role', async () => {
  const root = await mkdtemp(join(tmpdir(), 'knotport-first-run-'))
  try {
    const records = new Map<string, Bot>()
    const group = { id: 'fixture-group', name: 'Bots', parentPath: root }
    const store = {
      getBots: () => [...records.values()],
      saveBot: (bot: Bot) => records.set(bot.id, bot),
      removeBot: (id: string) => records.delete(id),
      getProjectGroups: () => [group],
      createProjectGroup: () => group,
      getFolderWorkspaces: () => [],
      updateFolderWorkspace: () => {}
    }
    const controller = new BotController({
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: This in-memory store supplies the bot and folder operations used here.
      getStore: () => store as unknown as RuntimeStore,
      notifyBotsWritten: () => {},
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: Home allocation reads only the returned workspace id.
      createFolderWorkspace: async ({ name }) => ({ id: name }) as FolderWorkspace,
      deleteFolderWorkspace: async () => {},
      deleteBotAutomations: async () => {},
      botsRoot: () => root,
      slackIconsRoot: () => root,
      filesystem: localBotHomeFilesystem
    })

    expect(BOT_FIRST_RUN_RULES).toContain('start the work they asked for')
    expect(BOT_FIRST_RUN_RULES).toContain('review and save in Bot settings')
    for (const [name, task] of [
      ['Reviewer', 'Please review the draft and suggest three edits.'],
      ['Writer', '请检查这份草稿，并提出三条修改建议。']
    ] as const) {
      const bot = await controller.create({ name })
      const sessionId = `${name}-home`
      await controller.setHome(bot.id, 'owner', sessionId)
      const items: AgentJournalRenderItem[] = [
        {
          itemId: 'prompt',
          revision: 1,
          sequence: 1,
          observedAt: 1,
          body: {
            kind: 'message',
            role: 'user',
            typedBy: { by: 'host' },
            blocks: [{ type: 'text', text: task }]
          }
        },
        {
          itemId: 'turn',
          revision: 1,
          sequence: 2,
          observedAt: 2,
          body: { kind: 'turn', turnId: 'fixture-turn', state: 'completed', userItemId: 'prompt' }
        }
      ]
      expect(ownerOpened({ items, openerIds: new Map() }, 'fixture-turn')).toBe(true)
      await controller.endFirstRun(bot.id, 'previous-home')
      expect(records.get(bot.id)?.firstRun).toBe(true)
      for (const other of controller.list().filter(({ id }) => id !== bot.id)) {
        await controller.endFirstRun(other.id, sessionId)
        expect(records.get(other.id)).toEqual(other)
      }
      await controller.endFirstRun(bot.id, sessionId)
      const finished = records.get(bot.id)
      expect(finished?.firstRun).toBeUndefined()
      await controller.endFirstRun(bot.id, sessionId)
      expect(records.get(bot.id)).toBe(finished)
      expect(await readFile(join(root, bot.folder, 'SOUL.md'), 'utf8')).toBe(starterSoul(bot.name))
    }

    const purpose = 'Summarize the weekly review for the owner.'
    const configured = await controller.create({ name: 'Weekly reviewer', seed: { purpose } })
    expect(await readFile(join(root, configured.folder, 'SOUL.md'), 'utf8')).toContain(purpose)
    const configuredHome = join(root, configured.folder)
    await writeBotHome(localBotHomeFilesystem, configuredHome, configured, 'A stale seed')
    expect(await readFile(join(configuredHome, 'SOUL.md'), 'utf8')).toContain(purpose)
    await expect(
      writeBotHome(localBotHomeFilesystem, configuredHome, controller.list()[0]!, 'Cross-bot seed')
    ).rejects.toThrow('bot_folder_not_owned')

    const soul = join(configuredHome, 'SOUL.md')
    const previous = await readFile(soul, 'utf8')
    const reviewed = `${previous}\n## Never\nKeep the workspace private.\n`
    const precondition = { expectedSignature: getDiskBaselineSignature(previous) }
    expect((await writeLocalTextFileWithDiskPrecondition(soul, reviewed, precondition)).ok).toBe(
      true
    )
    expect(
      (await writeLocalTextFileWithDiskPrecondition(soul, 'A stale edit', precondition)).ok
    ).toBe(false)
    expect(await readFile(soul, 'utf8')).toBe(reviewed)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
