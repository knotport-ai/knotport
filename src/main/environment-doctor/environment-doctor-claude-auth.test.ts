import { expect, it } from 'vitest'
import { runEnvironmentDoctor, type EnvironmentDoctorCommandResult } from './environment-doctor'

const result = (
  code: number | null,
  stdout = '',
  timedOut = false
): EnvironmentDoctorCommandResult => ({ code, stdout, stderr: '', timedOut })

async function claudeCheck(run: () => Promise<EnvironmentDoctorCommandResult>) {
  const report = await runEnvironmentDoctor(
    { worktreePath: '/fixture' },
    {
      platform: 'linux',
      isDirectory: async () => true,
      prepare: async () => {},
      findCommands: async () => new Set(),
      detectAgents: async () => ['claude'],
      readFile: async () => null,
      exists: async () => false,
      freeBytes: async () => null,
      run: (command, args) => {
        expect([command, ...args]).toEqual(['claude', 'auth', 'status', '--json'])
        return run()
      },
      runSetupScript: async () => {
        throw new Error('Fixture should not run setup')
      }
    }
  )
  return report.checks.find(({ id }) => id === 'agent.claude')
}

it('uses the Claude status record to distinguish signed in, signed out, and inconclusive', async () => {
  expect(await claudeCheck(async () => result(0, '{"loggedIn":true}'))).toMatchObject({
    status: 'pass'
  })
  expect(await claudeCheck(async () => result(1, '{"loggedIn":false}'))).toMatchObject({
    status: 'warn',
    remediation: expect.stringContaining('claude auth login')
  })
  const failed = [result(2, 'unknown command'), result(null), result(0, 'unrecognized output')]
  for (const status of failed) {
    const check = await claudeCheck(async () => status)
    expect(check?.message).toContain('status is unavailable')
    expect(check?.remediation).toBeUndefined()
  }

  const timedOut = await claudeCheck(async () => result(1, '{"loggedIn":false}', true))
  expect(timedOut?.message).toContain('timed out')
  expect(timedOut?.remediation).toBeUndefined()

  const inaccessible = await claudeCheck(async () => {
    throw Object.assign(new Error('Fixture spawn failure'), { code: 'EACCES' })
  })
  expect(inaccessible?.message).toContain('status is unavailable')
})
