import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, it } from 'vitest'
import { ALL_TUI_AGENTS } from './tui-agent-display-names'
import { TUI_AGENT_AUTO_PICK_ORDER } from './tui-agent-selection'

it('ships every Metro bitmap from a literal require, independent of the mobile test doubles', () => {
  const file = resolve('mobile/src/components/icons/mobile-agent-icon-assets.ts')
  const source = readFileSync(file, 'utf8')
  const names = new Set<string>()
  for (const match of source.matchAll(/['"]?([\w-]+)['"]?: require\('([^']+\.png)'\)/g)) {
    const [, agent, path] = match
    expect(existsSync(resolve(file, '..', path)), agent).toBe(true)
    if (!path.endsWith('-dark.png')) {
      names.add(agent)
    }
  }
  const inline = ['claude', 'claude-agent-teams', 'codex', 'openai-dots', 'pi', 'omp', 'aider']
  expect(new Set([...inline, ...names])).toEqual(new Set(ALL_TUI_AGENTS))
  expect(new Set(TUI_AGENT_AUTO_PICK_ORDER)).toEqual(
    new Set(ALL_TUI_AGENTS.filter((id) => id !== 'openai-dots'))
  )
})
