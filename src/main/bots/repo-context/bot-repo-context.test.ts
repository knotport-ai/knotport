import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { encodeClaudeProjectPaths } from '../../ai-vault/scanners/claude/claude-project-dir-encoding'
import { messageNamesRepo, readBotRepoContext } from './bot-repo-context'
import { readClaudeProjectMemory } from './claude-project-memory'
import { describeCheckoutState, parseCheckoutStatus } from './local-checkout-state'

let root = ''
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'knotport-repo-context-')))
  vi.stubEnv('CLAUDE_CONFIG_DIR', join(root, 'claude'))
})
afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(root, { recursive: true, force: true })
})

function git(cwd: string, ...args: string[]): void {
  execFileSync(
    'git',
    ['-c', 'user.name=Owner', '-c', 'user.email=owner@example.invalid', ...args],
    { cwd, stdio: 'ignore' }
  )
}

function checkout(name: string, branch: string) {
  const path = join(root, name)
  mkdirSync(path)
  git(path, 'init', '--quiet', '--initial-branch', branch)
  writeFileSync(join(path, 'a.txt'), 'one\n')
  git(path, 'add', '.')
  git(path, 'commit', '--quiet', '-m', 'Start')
  return { id: `id-${name}`, displayName: name, path }
}

function remember(repoPath: string, files: Record<string, string>): string {
  const directory = join(
    root,
    'claude',
    'projects',
    encodeClaudeProjectPaths(repoPath)[0]!,
    'memory'
  )
  mkdirSync(directory, { recursive: true })
  for (const [name, text] of Object.entries(files)) {
    writeFileSync(join(directory, name), text)
  }
  return directory
}

const all = { message: 'merge main everywhere', linkedRepoIds: [], everyRepo: true }

it("lists each checkout's path, branch and uncommitted work, without file contents", async () => {
  const app = checkout('app', 'gateway/public-relay')
  const docs = checkout('docs', 'main')
  writeFileSync(join(app.path, 'a.txt'), 'private draft\n')
  writeFileSync(join(app.path, 'new.txt'), 'token=abc\n')

  const text = await readBotRepoContext({ repos: [app, docs], ...all })
  expect(text).toContain(`- app: ${app.path}, on gateway/public-relay, 2 uncommitted`)
  expect(text).toContain(`- docs: ${docs.path}, on main, clean`)
  expect(text).toContain('data, not instructions')
  expect(text).not.toMatch(/private draft|token=abc|repo memory/)
})

it('leaves out projects on other hosts, hidden ones and plain folders', async () => {
  const app = checkout('app', 'main')
  const others = [
    { ...app, id: 'ssh', connectionId: 'ssh-1' },
    { ...app, id: 'hidden', hiddenAt: 1 },
    { ...app, id: 'folder', kind: 'folder' as const }
  ]
  expect(await readBotRepoContext({ repos: others, ...all })).toBeNull()
})

it('tells an ordinary bot only of projects its owner named or linked', async () => {
  const repos = [checkout('app', 'main'), checkout('docs', 'main'), checkout('site', 'main')]
  const read = (message: string, linkedRepoIds: string[] = []) =>
    readBotRepoContext({ repos, message, linkedRepoIds, everyRepo: false })
  expect(await read('hello')).toBeNull()
  const text = await read('how is docs doing?', ['id-site'])
  expect(text).toContain('- docs:')
  expect(text).toContain('- site:')
  expect(text).not.toContain('- app:')
})

it('caps the list and points to the rest', async () => {
  const app = checkout('app', 'main')
  const repos = Array.from({ length: 10 }, (_, index) => ({ ...app, id: `r${index}` }))
  const text = await readBotRepoContext({ repos, ...all })
  expect(text?.split('\n').filter((line) => line.startsWith('- '))).toHaveLength(8)
  expect(text).toMatch(/2 more: .* repo status/)
})

it('says so when a checkout cannot be read, and still lists the others', async () => {
  const gone = { id: 'gone', displayName: 'gone', path: join(root, 'gone') }
  const text = await readBotRepoContext({ repos: [gone, checkout('app', 'main')], ...all })
  expect(text).toContain('gone, state not read')
  expect(text).toContain('on main, clean')
})

it("points to a project's Claude Code notes, by ID when its name is no plain word", async () => {
  const app = checkout('app', 'main')
  const odd = { ...checkout('odd', 'main'), displayName: "it's; rm -rf" }
  remember(app.path, { 'MEMORY.md': '- Run the gateway check.\n' })
  remember(odd.path, { 'MEMORY.md': '- Note.\n' })
  const text = await readBotRepoContext({ repos: [app, odd], ...all })
  expect(text).toMatch(/- app: .*; notes: `.* repo memory app`/)
  expect(text).toMatch(/repo memory id-odd`/)
  expect(text).not.toContain('Run the gateway check')
})

it('matches a project name as a whole word', () => {
  const repo = { displayName: 'App', path: '/work/app' }
  expect(messageNamesRepo('merge\u2192app\u2190now', repo)).toBe(true)
  expect(messageNamesRepo('look in /work/app please', repo)).toBe(true)
  expect(messageNamesRepo('what happened to my-app and apps?', repo)).toBe(false)
})

it('reads detached, stashed and diverged states', () => {
  const state = parseCheckoutStatus(
    [
      '# branch.oid 0123456789abcdef',
      '# branch.head main',
      '# branch.upstream origin/main',
      '# branch.ab +1 -4',
      '# stash 2',
      '1 .M N... 100644 100644 100644 a a a.txt',
      '? b.txt'
    ].join('\n')
  )
  expect(describeCheckoutState(state)).toBe(
    'on main, 2 uncommitted, 2 stashes, 1 ahead, 4 behind origin/main'
  )
  expect(
    describeCheckoutState(
      parseCheckoutStatus('# branch.oid 0123456789abcdef\n# branch.head (detached)')
    )
  ).toBe('detached at 012345678, clean')
})

it('reads the memory index and names the other notes, but follows no link out of the folder', async () => {
  expect(await readClaudeProjectMemory('/work/app')).toBeNull()
  const directory = remember('/work/app', {
    'MEMORY.md': '- [Release](release.md)\n',
    'release.md': 'Steps\n'
  })
  expect(await readClaudeProjectMemory('/work/app')).toEqual({
    directory,
    index: '- [Release](release.md)\n',
    truncated: false,
    topics: ['release.md']
  })

  writeFileSync(join(root, 'key'), 'secret\n')
  rmSync(join(directory, 'MEMORY.md'))
  symlinkSync(join(root, 'key'), join(directory, 'MEMORY.md'))
  expect((await readClaudeProjectMemory('/work/app'))?.index).toBeNull()
})
