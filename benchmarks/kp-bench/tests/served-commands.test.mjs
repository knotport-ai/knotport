import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  checkServedCommands,
  collectServedMethods,
  extractCommandMentions,
  resolveCommand
} from '../runner/served-commands.mjs'

const tempDirs = []

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

function fakeRepo({ preamble, standIn, commands }) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'kp-served-commands-'))
  tempDirs.push(root)
  mkdirSync(path.join(root, 'rules'))
  mkdirSync(path.join(root, 'host'))
  writeFileSync(path.join(root, 'rules', 'preamble.ts'), preamble)
  writeFileSync(path.join(root, 'host', 'serve.ts'), standIn)
  const tablePath = path.join(root, 'table.json')
  writeFileSync(
    tablePath,
    JSON.stringify({
      schemaVersion: 1,
      description: 'test table',
      preambleSources: ['rules/preamble.ts'],
      standInSources: ['host'],
      commands
    })
  )
  return checkServedCommands({ repoRoot: root, tablePath })
}

describe('served command cross-check', () => {
  it('passes for the committed preambles, table and stand-in host', () => {
    const report = checkServedCommands()
    expect(report.findings).toEqual([])
    expect(report.commandsMentioned).toEqual(
      expect.arrayContaining(['bot item deliver', 'orchestration worker-start', 'slack'])
    )
  })

  it('extracts command paths and resolves them to their longest listed prefix', () => {
    const text =
      'Run `${BOT_KNOTPORT_CLI} bot item deliver 3 --summary x` or `knotport slack find`.'
    expect(extractCommandMentions(text).map((mention) => mention.words)).toEqual([
      'bot item deliver',
      'slack find'
    ])
    const commands = { slack: {}, 'bot item': {}, 'bot item deliver': {} }
    expect(resolveCommand('bot item deliver', commands)).toBe('bot item deliver')
    expect(resolveCommand('slack find', commands)).toBe('slack')
    expect(resolveCommand('bot frobnicate', commands)).toBeNull()
    expect(
      collectServedMethods([
        "case 'bots.items.add':\nif (method === 'friction.report') {}\nif (method !== 'artifacts.share') {}\nwrite.method === 'bots.items.done'"
      ])
    ).toEqual(new Set(['bots.items.add', 'friction.report', 'artifacts.share']))
  })

  it('reports unmapped commands, unserved methods and stale unserved declarations', () => {
    const report = fakeRepo({
      preamble: [
        'const deliver = `${BOT_KNOTPORT_CLI} bot item deliver`',
        'const frobnicate = `${BOT_KNOTPORT_CLI} bot frobnicate`',
        'const tools = `${BOT_KNOTPORT_CLI} bot tools`'
      ].join('\n'),
      standIn: "switch (method) {\n  case 'bots.tools.list':\n    return {}\n}",
      commands: {
        'bot item deliver': { methods: ['bots.items.deliver'] },
        'bot tools': { methods: ['bots.tools.list'], unserved: 'Not part of the worlds.' }
      }
    })
    expect(report.ok).toBe(false)
    expect(report.findings.map((entry) => [entry.rule, entry.match])).toEqual([
      ['served-command-unmapped', 'knotport bot frobnicate'],
      ['served-command-unserved', 'bots.items.deliver'],
      ['served-command-stale-unserved', 'bot tools']
    ])
    expect(report.findings[0]).toMatchObject({ file: 'rules/preamble.ts', line: 2 })
  })
})
