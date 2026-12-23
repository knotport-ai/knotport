import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AgentJournalMessageItem } from '../../shared/agent-session/journal/agent-session-journal-types'
import { localBotHomeFilesystem } from './bot-home'
import { createBotTurnContext } from './bot-turn-context'

const SESSION = '33333333-3333-4333-8333-333333333333'
const hi: AgentJournalMessageItem = {
  kind: 'message',
  role: 'user',
  blocks: [{ type: 'text', text: 'hi' }]
}

let directory = ''
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'knotport-bot-turn-repos-'))
  writeFileSync(join(directory, 'SOUL.md'), '# Bot\n')
  writeFileSync(join(directory, 'MEMORY.md'), '# Memory\n')
})
afterEach(() => rmSync(directory, { recursive: true, force: true }))

it('gives a turn the checkouts, again only once they changed, and survives a failed read', async () => {
  const repoContext = vi.fn(async (): Promise<string | null> => '- app: /work/app, on main, clean')
  const context = createBotTurnContext(
    localBotHomeFilesystem,
    ...([undefined, undefined, undefined, undefined, undefined, undefined] as const),
    ...([undefined, undefined, undefined, undefined] as const),
    repoContext
  )
  context.launched(SESSION, 'bot-1', directory, { soul: '# Bot\n', memory: '# Memory\n' }, true, {
    block: '## Tools\n\nTools.\n\n## Rules\n\nRules.',
    name: 'Bot',
    delivered: true,
    rebuilt: false,
    recorded: null
  })
  const turn = async () => {
    const plan = await context.plan(SESSION, hi, undefined)
    plan?.given({ instructionsRecorded: true })
    return plan?.text ?? ''
  }

  expect(await turn()).toContain('on main, clean')
  expect(repoContext).toHaveBeenCalledWith('bot-1', SESSION, hi)
  expect(await turn()).not.toContain('/work/app')
  repoContext.mockResolvedValue('- app: /work/app, on main, 1 uncommitted')
  expect(await turn()).toContain('1 uncommitted')
  repoContext.mockRejectedValue(new Error('git is missing'))
  expect(await turn()).not.toContain('/work/app')
})
