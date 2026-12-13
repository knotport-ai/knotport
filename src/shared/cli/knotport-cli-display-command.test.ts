import { describe, expect, it } from 'vitest'
import {
  KNOTPORT_CLI_SHELL_LAUNCHER,
  knotportCliDisplayToolInput
} from './knotport-cli-display-command'

const launcher = KNOTPORT_CLI_SHELL_LAUNCHER

describe('knotportCliDisplayToolInput', () => {
  it.each([
    ['input start', `${launcher} bot item list`, 'knotport bot item list'],
    [
      'chain',
      `cd ~/home; ${launcher} a && ${launcher} b\nif ${launcher} c; then { ${launcher} d; }; fi`,
      'cd ~/home; knotport a && knotport b\nif knotport c; then { knotport d; }; fi'
    ],
    [
      'env assignment and timeout',
      `FOO=1 ${launcher} a; timeout 30 ${launcher} b`,
      'FOO=1 knotport a; timeout 30 knotport b'
    ],
    ['quoted env assignment', `FOO="a b" BAR='c' ${launcher} a`, `FOO="a b" BAR='c' knotport a`],
    ['launcher in an assignment value', `FOO="${launcher}" ls`, `FOO="${launcher}" ls`],
    ['escaped separator', `echo \\; ${launcher} bot`, `echo \\; ${launcher} bot`],
    [
      'line continuation inside a quoted argument',
      `echo "first\\\n; ${launcher} bot"`,
      `echo "first\\\n; ${launcher} bot"`
    ],
    ['grep pattern', `rg -F '${launcher}' src`, `rg -F '${launcher}' src`],
    ['quoted argument', `echo "x; ${launcher} y"`, `echo "x; ${launcher} y"`],
    ['unclosed quote', `echo 'a; ${launcher} b`, `echo 'a; ${launcher} b`]
  ])('%s', (_case, input, expected) => {
    expect(knotportCliDisplayToolInput('Bash', input)).toBe(expected)
  })

  it('rewrites only for shell tools', () => {
    expect(knotportCliDisplayToolInput('Grep', `${launcher} bot`)).toBe(`${launcher} bot`)
    expect(knotportCliDisplayToolInput('exec_command', `${launcher} bot`)).toBe('knotport bot')
  })
})
