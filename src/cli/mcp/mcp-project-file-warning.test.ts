import { execFileSync } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { projectFileWarning } from './mcp-project-file-warning'

let repo: string
const git = (...args: string[]): Buffer => execFileSync('git', ['-C', repo, ...args])
const warning = (name = '.mcp.json'): Promise<string> => projectFileWarning(repo, join(repo, name))

beforeEach(async () => {
  repo = await mkdtemp(join(tmpdir(), 'kp-project-file-'))
})
afterEach(() => rm(repo, { recursive: true, force: true }))

it('says the file holds a token, outside a repository too', async () => {
  const said = await warning()
  expect(said).toMatch(/holds a client token\. Don't commit or share that file\.$/)
})

it('says when git would share the file', async () => {
  git('init', '-q')
  // Its folder need not exist yet.
  expect(await warning('.cursor/mcp.json')).toContain('add it to .gitignore')

  await writeFile(join(repo, '.gitignore'), '.mcp.json\n')
  expect(await warning()).toMatch(/share that file\.$/)

  await writeFile(join(repo, '.mcp.json'), '{}')
  git('add', '-f', '.mcp.json')
  expect(await warning()).toContain('Git already tracks it')
})
