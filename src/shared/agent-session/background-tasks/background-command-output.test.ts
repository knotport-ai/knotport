import { execFileSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'
import {
  backgroundOutputFileFromReply,
  backgroundOutputTail,
  followBackgroundOutputCommand
} from './background-command-output'

describe('background command output', () => {
  it.skipIf(process.platform === 'win32')(
    'quotes the output file so a POSIX shell reads back exactly that path',
    () => {
      const path = `/tmp/it's a "dir"/$(touch pwned)/\`x\`;|&.output`
      const command = followBackgroundOutputCommand(path, 'darwin')!
      // The shell sees the command's own words; the path must arrive as one literal argument.
      const words = execFileSync(
        '/bin/sh',
        ['-c', `set -- ${command.replace(/^tail /, '')}; printf '%s' "$5"`],
        { encoding: 'utf8' }
      )
      expect(words).toBe(path)
    }
  )

  it('refuses a path it cannot quote for the host shell', () => {
    expect(followBackgroundOutputCommand('/tmp/a\nb', 'linux')).toBeNull()
    expect(followBackgroundOutputCommand('C:\\out\\$env:x.output', 'win32')).toBeNull()
    expect(followBackgroundOutputCommand("C:\\it's\\task.output", 'win32')).toBe(
      `powershell -NoProfile -Command "Get-Content -LiteralPath 'C:\\it''s\\task.output' -Tail 200 -Wait"`
    )
  })

  it('takes only an absolute file from the backgrounding reply', () => {
    expect(
      backgroundOutputFileFromReply(
        'Command running in background with ID: b1. Output is being written to: /tmp/claude-1/tasks/b1.output'
      )
    ).toBe('/tmp/claude-1/tasks/b1.output')
    expect(backgroundOutputFileFromReply('Output is being written to: tasks/b1.output')).toBeNull()
  })

  it('drops a partial first line and keeps what a terminal would show', () => {
    const bytes = new TextEncoder().encode('ial line\n\u001b[32mok\u001b[0m\n10%\r55%\r100%\n')
    expect(backgroundOutputTail(bytes, true)).toEqual({ text: 'ok\n100%', truncated: true })
  })
})
