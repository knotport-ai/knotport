import { describe, expect, it, vi } from 'vitest'
import type { runProcess } from '@knotport/process-host'
import { isOpenCodeClientProcess, sweepProcessIdentities } from './opencode-client-sweep'

function okStdout(stdout: string) {
  return {
    stdout,
    stderr: '',
    code: 0,
    signal: null,
    timedOut: false,
    outputTruncated: false
  }
}

describe('sweepProcessIdentities', () => {
  it('uses ucomm= on macOS and only reads args= for candidate matching PIDs', async () => {
    const calls: { program: string; args: string[] }[] = []
    const run = vi.fn(async (spec: Parameters<typeof runProcess>[0]) => {
      calls.push({ program: spec.program, args: [...(spec.args ?? [])] })
      if (spec.args?.includes('pid=,ppid=,etime=,ucomm=')) {
        return okStdout(
          [
            '100 1 01:00 zsh',
            '200 100 00:30 curl',
            '300 100 00:10 opencode',
            '301 100 00:10 opencode'
          ].join('\n')
        )
      }
      if (spec.args?.includes('-p') && spec.args?.includes('300,301')) {
        return okStdout(
          [
            '300 100 00:10 /opt/homebrew/bin/opencode --attach',
            '301 100 00:10 /opt/homebrew/bin/opencode serve'
          ].join('\n')
        )
      }
      throw new Error(`Unexpected ps invocation: ${JSON.stringify(spec.args)}`)
    }) as unknown as typeof runProcess

    const rows = await sweepProcessIdentities({ platform: 'darwin', run, nowMs: 100_000 })

    expect(calls).toEqual([
      { program: 'ps', args: ['-eo', 'pid=,ppid=,etime=,ucomm='] },
      { program: 'ps', args: ['-o', 'pid=,ppid=,etime=,args=', '-p', '300,301'] }
    ])
    // Unrelated curl process never had its argv read, while parent tree is preserved.
    expect(rows.find((row) => row.pid === 200)?.argv).toEqual([])
    expect(rows.find((row) => row.pid === 100)?.ppid).toBe(1)
    expect(isOpenCodeClientProcess(rows.find((row) => row.pid === 300)!)).toBe(true)
    expect(isOpenCodeClientProcess(rows.find((row) => row.pid === 301)!)).toBe(false)
  })

  it('skips the args= pass completely when no candidate executable matches on Linux', async () => {
    const calls: { program: string; args: string[] }[] = []
    const run = vi.fn(async (spec: Parameters<typeof runProcess>[0]) => {
      calls.push({ program: spec.program, args: [...(spec.args ?? [])] })
      return okStdout('100 1 01:00\n200 100 00:30\n')
    }) as unknown as typeof runProcess

    const rows = await sweepProcessIdentities({
      platform: 'linux',
      run,
      nowMs: 100_000,
      readProcExe: async (pid) => (pid === 100 ? '/bin/bash' : '/usr/bin/curl')
    })

    expect(calls).toEqual([{ program: 'ps', args: ['-eo', 'pid=,ppid=,etime='] }])
    expect(
      rows.map((row) => ({ pid: row.pid, executable: row.executable, argv: row.argv }))
    ).toEqual([
      { pid: 100, executable: '/bin/bash', argv: [] },
      { pid: 200, executable: '/usr/bin/curl', argv: [] }
    ])
  })
})
