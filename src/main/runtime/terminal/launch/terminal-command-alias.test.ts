import { expect, it } from 'vitest'
import { resolveTerminalCommandAlias } from './qoder-terminal-command-resolution'
import {
  resolveStructuredAgentCommand,
  resolveStructuredAgentCommandAsync
} from '../../../native-chat/agent-launch/structured-agent-command-resolution'
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const cases = [
  ['codebuddy', 'cbc'],
  ['codebuddy', 'codebuddy-code'],
  ['kimi', 'kimi-code']
] as const

it.each(cases)('uses %s alias %s for terminal launches and saved resumes', async (agent, alias) => {
  const command = `cd '/work folder' && ${agent} --resume 'session one'`
  const config = { agentCommand: `${agent} --model auto`, agentArgs: '', agentEnv: {} }
  const input = { command, launchAgent: agent, launchConfig: config }
  const found = async () => new Set([alias])
  const result = await resolveTerminalCommandAlias(input, { shell: 'posix' }, found)
  expect(result.command).toBe(command.replace(agent, alias))
  expect(result.launchConfig.agentCommand).toBe(`${alias} --model auto`)
  for (const cmd of [`/opt/bin/${agent}`, `echo ${agent}`, `wrapper -- ${agent}`]) {
    const custom = { ...input, command: cmd }
    expect(await resolveTerminalCommandAlias(custom, { shell: 'posix' }, found)).toBe(custom)
  }
  expect(
    await resolveTerminalCommandAlias(
      input,
      { shell: 'posix' },
      async () => new Set([agent, alias])
    )
  ).toBe(input)
})

it('does not probe a local PATH for a remote shell', async () => {
  const remote = { launchAgent: 'kimi' as const, command: 'kimi --auto' }
  expect(
    await resolveTerminalCommandAlias(remote, { connectionId: 'remote', shell: 'posix' })
  ).toBe(remote)
})

it('preserves Qoder dispatch and primary command preference', async () => {
  const request = { launchAgent: 'qoder' as const, command: 'qodercli --resume thread' }
  const resolved = await resolveTerminalCommandAlias(
    request,
    { shell: 'posix' },
    async () => new Set(['qoder'])
  )
  expect(resolved.command).toBe('qoder --resume thread')
})

it.skipIf(process.platform === 'win32').each(cases)(
  'resolves %s ACP through %s on PATH',
  async (agent, alias) => {
    const homePath = await mkdtemp(join(tmpdir(), 'agent-command-'))
    try {
      const executable = join(homePath, alias)
      await writeFile(executable, '#!/bin/sh\nexit 0\n')
      await chmod(executable, 0o755)
      const options = { homePath, pathEnv: homePath, installDirAllowed: () => false }
      for (const resolve of [resolveStructuredAgentCommand, resolveStructuredAgentCommandAsync]) {
        expect((await resolve(agent, {}, options)).command).toBe(executable)
        const explicit = { agentCmdOverrides: { [agent]: `${executable} --custom` } }
        expect((await resolve(agent, explicit, options)).prefixArgs).toEqual(['--custom'])
      }
    } finally {
      await rm(homePath, { recursive: true, force: true })
    }
  }
)
