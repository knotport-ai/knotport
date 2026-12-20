import { execFileSync } from 'node:child_process'
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { materializeCheckouts } from './bot-orchestration-eval-checkout'
import { evalCheckoutSources } from './bot-orchestration-eval-conversation'
import { WORKBENCH_NAME } from './bot-orchestration-eval-fixtures'

const ENV_KEY = 'KNOTPORT_BOT_EVAL_KNOTPORT_CHECKOUT'

function git(cwd: string, args: string[]): void {
  execFileSync(
    'git',
    ['-c', 'user.name=Owner', '-c', 'user.email=owner@example.invalid', ...args],
    { cwd, stdio: 'ignore' }
  )
}

async function sourceRepo(root: string): Promise<string> {
  const dir = join(root, 'source')
  execFileSync('git', ['init', '--quiet', '--initial-branch', 'main', dir], { stdio: 'ignore' })
  await writeFile(join(dir, 'README.md'), '# source\n')
  await writeFile(join(dir, 'package.json'), '{"name":"source"}\n')
  await writeFile(join(dir, 'index.ts'), 'export const value = 1\n')
  git(dir, ['add', '.'])
  git(dir, ['commit', '--quiet', '-m', 'Start'])
  return dir
}

describe('evalCheckoutSources', () => {
  const saved = process.env[ENV_KEY]
  const roots: string[] = []

  afterEach(async () => {
    if (saved === undefined) {
      delete process.env[ENV_KEY]
    } else {
      process.env[ENV_KEY] = saved
    }
    await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
  })

  it('reads the checkout set after the module was imported', async () => {
    const root = await mkdtemp(join(tmpdir(), 'kp-eval-checkout-'))
    roots.push(root)
    delete process.env[ENV_KEY]
    expect(evalCheckoutSources()[WORKBENCH_NAME]).toBeUndefined()

    // The bridge sets the env only after importing the conversation module.
    process.env[ENV_KEY] = await sourceRepo(root)
    const sources = evalCheckoutSources()
    expect(sources[WORKBENCH_NAME]).toBe(process.env[ENV_KEY])
    expect(sources.knotport).toBe(process.env[ENV_KEY])

    const dest = join(root, 'home', WORKBENCH_NAME)
    await materializeCheckouts([{ displayName: WORKBENCH_NAME, path: dest }], sources)
    const files = (await readdir(dest)).filter((name) => name !== '.git').sort()
    expect(files).toEqual(['README.md', 'index.ts', 'package.json'])
  })

  it('falls back to a placeholder only when no checkout is set', async () => {
    const root = await mkdtemp(join(tmpdir(), 'kp-eval-checkout-'))
    roots.push(root)
    delete process.env[ENV_KEY]
    const dest = join(root, 'home', WORKBENCH_NAME)
    await materializeCheckouts([{ displayName: WORKBENCH_NAME, path: dest }], evalCheckoutSources())
    const files = (await readdir(dest)).filter((name) => name !== '.git')
    expect(files).toEqual(['README.md'])
  })
})
