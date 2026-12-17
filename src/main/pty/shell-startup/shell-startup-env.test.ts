import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  __resetShellStartupEnvCache,
  readBashStartupEnvVar,
  readShellStartupEnvVarAsync
} from './shell-startup-env'

let home: string | undefined

afterEach(() => {
  vi.unstubAllEnvs()
  if (home) {
    rmSync(home, { recursive: true, force: true })
  }
  __resetShellStartupEnvCache()
})

describe('readBashStartupEnvVar', () => {
  it('joins adjacent quoted and bare parts into one word, as the shell does', () => {
    const dir = mkdtempSync(join(tmpdir(), 'knotport-shell-startup-env-'))
    home = dir
    const values = [
      '"$HOME/.config"',
      '"$HOME"/.config',
      '"$HOME"/".config"',
      `"$HOME"'/.config'`,
      '$HOME/".config"',
      '~/".config"'
    ]
    const resolved = values.map((value) => {
      __resetShellStartupEnvCache()
      writeFileSync(join(dir, '.bash_profile'), `export XDG_CONFIG_HOME=${value}\n`)
      return readBashStartupEnvVar('XDG_CONFIG_HOME', dir)
    })
    expect(resolved).toEqual(values.map(() => `${dir}/.config`))
  })
})

it.skipIf(process.platform === 'win32')(
  'follows ZDOTDIR when reading an agent home asynchronously',
  async () => {
    home = mkdtempSync(join(tmpdir(), 'shell-agent-home-'))
    vi.stubEnv('HOME', home)
    vi.stubEnv('SHELL', '/bin/zsh')
    mkdirSync(join(home, 'dotfiles'))
    writeFileSync(join(home, '.zshenv'), 'export ZDOTDIR="$HOME/dotfiles"')
    writeFileSync(join(home, 'dotfiles', '.zprofile'), 'export GROK_HOME="$HOME/profile"')
    writeFileSync(join(home, 'dotfiles', '.zlogin'), 'export GROK_HOME="$HOME/login"')
    expect(await readShellStartupEnvVarAsync('GROK_HOME')).toBe(join(home, 'login'))
  }
)
