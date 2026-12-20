import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FrictionListResult, FrictionReportResult } from '../../shared/harness/friction-report'
import {
  findCommandSpec,
  normalizeCommandPositionals,
  parseArgs,
  validateCommandAndFlags
} from '../arguments/args'
import { specPaths } from '../discovery/command-spec'
import { formatCommandHelp, formatGroupHelp } from '../discovery/help'
import { HANDLER_COMMAND_KEYS } from '../dispatch/dispatch'
import { RuntimeClient } from '../runtime/client'
import { COMMAND_SPECS } from '../specs'
import { FRICTION_HANDLERS } from './friction-commands'
import { FRICTION_HANDLER_GROUP } from './friction-handler-group'

// Labels agents tried before the kind was open (first guesses, then retries), plus spelling variants.
const FIELD_LABELS = [
  'cli',
  'wrong-state',
  'confusing-output',
  'confusing-command',
  'unsupported',
  'unavailable-command',
  'stale-state',
  'unsupported-command',
  'bug',
  'other',
  'missing-signal',
  'truncated-output',
  'prompt-contradiction',
  'Wrong_State',
  'Confusing Output',
  'TRUNCATED_OUTPUT',
  'a label far longer than the forty characters kept'
] as const

const runReport = FRICTION_HANDLERS['friction report']!
const runList = FRICTION_HANDLERS['friction list']!
const COMMAND_PATHS = COMMAND_SPECS.flatMap((spec) => specPaths(spec))

const success = <T>(result: T) => ({
  ok: true as const,
  id: 'call',
  result,
  _meta: { runtimeId: 'runtime-1' }
})

let dir: string
let client: RuntimeClient
let printed: string[]

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'friction-cli-'))
  client = new RuntimeClient(dir, 1000, null, null)
  printed = []
  vi.spyOn(console, 'log').mockImplementation((line: string) => {
    printed.push(line)
  })
})

afterEach(async () => {
  vi.restoreAllMocks()
  await rm(dir, { recursive: true, force: true })
})

describe('knotport friction report|list CLI', () => {
  it('validates command specs, handler group registration, and flag parsing cleanly', async () => {
    expect(HANDLER_COMMAND_KEYS.has('friction report')).toBe(true)
    expect(HANDLER_COMMAND_KEYS.has('friction list')).toBe(true)
    expect(Object.keys(await FRICTION_HANDLER_GROUP.load()).toSorted()).toEqual(
      FRICTION_HANDLER_GROUP.keys.toSorted()
    )

    const parsedReport = normalizeCommandPositionals(
      COMMAND_SPECS,
      parseArgs(
        [
          'friction',
          'report',
          '--kind',
          'truncated-output',
          '--where',
          'knotport terminal read',
          '--note',
          'Tail dropped first error',
          '--task-id',
          'task_1',
          '--dispatch-id',
          'ctx_1',
          '--json'
        ],
        COMMAND_PATHS,
        COMMAND_SPECS
      )
    )
    expect(parsedReport.commandPath).toEqual(['friction', 'report'])
    expect(() => validateCommandAndFlags(COMMAND_SPECS, parsedReport)).not.toThrow()

    const parsedList = normalizeCommandPositionals(
      COMMAND_SPECS,
      parseArgs(
        [
          'friction',
          'list',
          '--since',
          '7d',
          '--kind',
          'missing-signal',
          '--limit',
          '10',
          '--json'
        ],
        COMMAND_PATHS,
        COMMAND_SPECS
      )
    )
    expect(parsedList.commandPath).toEqual(['friction', 'list'])
    expect(() => validateCommandAndFlags(COMMAND_SPECS, parsedList)).not.toThrow()
  })

  it('calls friction.report and formats JSON and human output', async () => {
    const sample: FrictionReportResult = {
      report: {
        id: '11111111-2222-4333-8444-555555555555',
        created_at: '2026-12-18T12:00:00.000Z',
        kind: 'prompt-contradiction',
        kindRaw: null,
        severity: null,
        where_ref: 'src/main/bots/bot-preamble.ts',
        note: 'Conflicting guidance on retry wording',
        task_id: 'task_42',
        dispatch_id: 'ctx_99',
        agent: 'claude',
        harness_profile: 'frontier-native'
      }
    }
    const call = vi.spyOn(client, 'call').mockResolvedValue(success(sample))

    await runReport({
      flags: new Map([
        ['kind', 'prompt-contradiction'],
        ['where', 'src/main/bots/bot-preamble.ts'],
        ['note', 'Conflicting guidance on retry wording'],
        ['task-id', 'task_42'],
        ['dispatch-id', 'ctx_99']
      ]),
      client,
      cwd: dir,
      json: true
    })

    expect(call).toHaveBeenCalledWith('friction.report', {
      kind: 'prompt-contradiction',
      where: 'src/main/bots/bot-preamble.ts',
      note: 'Conflicting guidance on retry wording',
      taskId: 'task_42',
      dispatchId: 'ctx_99'
    })
    expect(JSON.parse(printed.join('\n')).result).toEqual(sample)

    printed = []
    await runReport({
      flags: new Map([
        ['kind', 'prompt-contradiction'],
        ['where', 'src/main/bots/bot-preamble.ts'],
        ['note', 'Conflicting guidance on retry wording']
      ]),
      client,
      cwd: dir,
      json: false
    })
    const human = printed.join('\n')
    expect(human).toContain('Recorded friction report 11111111-2222-4333-8444-555555555555')
    expect(human).toContain('Kind: prompt-contradiction')
    expect(human).toContain('Where: src/main/bots/bot-preamble.ts')
    expect(human).toContain('Harness profile: frontier-native')
  })

  it('calls friction.list and formats JSON, human rows, empty state, and pagination hint', async () => {
    const page: FrictionListResult = {
      reports: [
        {
          id: '11111111-2222-4333-8444-555555555555',
          created_at: '2026-12-18T12:00:00.000Z',
          kind: 'other',
          kindRaw: 'tool-confusion',
          severity: 'slowed',
          where_ref: 'knotport worktree ps',
          note: 'Two commands returned overlapping status fields',
          task_id: 'task_7',
          dispatch_id: null,
          agent: 'codex',
          harness_profile: 'guided'
        }
      ],
      count: 1,
      hasMore: true,
      nextCursor: '2026-12-18T12:00:00.000Z|11111111-2222-4333-8444-555555555555'
    }
    const call = vi.spyOn(client, 'call').mockResolvedValue(success(page))

    await runList({
      flags: new Map([
        ['since', '2026-12-18T00:00:00Z'],
        ['kind', 'tool-overlap'],
        ['limit', '1']
      ]),
      client,
      cwd: dir,
      json: true
    })
    expect(call).toHaveBeenCalledWith('friction.list', {
      since: '2026-12-18T00:00:00.000Z',
      kind: 'tool-overlap',
      limit: 1
    })
    expect(JSON.parse(printed.join('\n')).result).toEqual(page)

    printed = []
    await runList({ flags: new Map([['since', '7d']]), client, cwd: dir, json: false })
    const human = printed.join('\n')
    expect(human).toContain('[other (tool-confusion)] slowed')
    expect(human).toContain('knotport worktree ps')
    expect(human).toContain('task=task_7')
    expect(human).toContain('Next page: --cursor')

    printed = []
    call.mockResolvedValueOnce(success({ reports: [], count: 0, hasMore: false, nextCursor: null }))
    await runList({ flags: new Map(), client, cwd: dir, json: false })
    expect(printed.join('\n')).toBe('No friction reports found.')
  })

  it('records every field label with exit 0, sending the canonical kind, raw label and severity', async () => {
    const call = vi.spyOn(client, 'call').mockResolvedValue(success({ report: { id: 'r' } }))
    for (const [index, label] of FIELD_LABELS.entries()) {
      await expect(
        runReport({
          flags: new Map([
            ['kind', label],
            ['severity', index % 3 === 0 ? 'blocked' : 'urgent-ish'],
            ['note', `note ${index}`]
          ]),
          client,
          cwd: dir,
          json: true
        })
      ).resolves.toBeUndefined()
    }
    expect(call).toHaveBeenCalledTimes(FIELD_LABELS.length)
    const sent = call.mock.calls.map(([, params]) => params)
    expect(sent[0]).toEqual({ kind: 'other', kindRaw: 'cli', severity: 'blocked', note: 'note 0' })
    expect(sent[9]).toEqual({ kind: 'other', note: 'note 9', severity: 'blocked' })
    expect(sent[11]).toEqual({ kind: 'truncated-output', note: 'note 11' })
    expect(sent[15]).toEqual({
      kind: 'truncated-output',
      kindRaw: 'TRUNCATED_OUTPUT',
      severity: 'blocked',
      note: 'note 15'
    })
    expect(sent[16]).toMatchObject({ kindRaw: 'a label far longer than the forty charac' })
    // No --where and no --kind still record.
    await runReport({ flags: new Map([['note', 'n']]), client, cwd: dir, json: false })
    expect(call).toHaveBeenLastCalledWith('friction.report', { kind: 'other', note: 'n' })
  })

  it('lists kindRaw and severity in --json and accepts any --kind filter', async () => {
    const report = {
      id: '11111111-2222-4333-8444-555555555555',
      created_at: '2026-12-18T12:00:00.000Z',
      kind: 'other' as const,
      kindRaw: 'stale-state',
      severity: 'blocked' as const,
      where_ref: '',
      note: 'The item showed In progress after delivery',
      task_id: null,
      dispatch_id: null,
      agent: null,
      harness_profile: null
    }
    const page: FrictionListResult = {
      reports: [report],
      count: 1,
      hasMore: false,
      nextCursor: null
    }
    const call = vi.spyOn(client, 'call').mockResolvedValue(success(page))
    await runList({ flags: new Map([['kind', 'Stale-State']]), client, cwd: dir, json: true })
    expect(call).toHaveBeenCalledWith('friction.list', { kind: 'Stale-State' })
    const printedReport = JSON.parse(printed.join('\n')).result.reports[0]
    expect(printedReport).toMatchObject({ kindRaw: 'stale-state', severity: 'blocked' })
  })

  it('rejects invalid --since, --limit, and --cursor before calling the runtime', async () => {
    const call = vi.spyOn(client, 'call')

    await expect(
      runList({ flags: new Map([['since', 'last-tuesday']]), client, cwd: dir, json: true })
    ).rejects.toThrow(/Invalid --since/)

    await expect(
      runList({ flags: new Map([['limit', '501']]), client, cwd: dir, json: true })
    ).rejects.toThrow(/--limit must be at most 500/)

    await expect(
      runList({ flags: new Map([['cursor', 'bad-cursor']]), client, cwd: dir, json: true })
    ).rejects.toThrow(/Invalid --cursor/)

    await expect(
      runReport({ flags: new Map([['kind', 'cli']]), client, cwd: dir, json: true })
    ).rejects.toThrow(/Missing required --note/)

    expect(call).not.toHaveBeenCalled()
  })

  it('renders English-only help text for the friction group and subcommands', () => {
    const groupHelp = formatGroupHelp(COMMAND_SPECS, ['friction'])
    const reportSpec = findCommandSpec(COMMAND_SPECS, ['friction', 'report'])
    const listSpec = findCommandSpec(COMMAND_SPECS, ['friction', 'list'])
    expect(reportSpec).toBeDefined()
    expect(listSpec).toBeDefined()

    const helpBlocks = [groupHelp, formatCommandHelp(reportSpec!), formatCommandHelp(listSpec!)]
    for (const block of helpBlocks) {
      // English-only printable ASCII check.
      const isAsciiEnglish = [...block].every((char) => {
        const code = char.charCodeAt(0)
        return code === 9 || code === 10 || code === 13 || (code >= 32 && code <= 126)
      })
      expect(isAsciiEnglish).toBe(true)
    }
    expect(groupHelp).toContain('report')
    expect(groupHelp).toContain('list')
    expect(helpBlocks[1]).toContain('--kind <label>')
    expect(helpBlocks[1]).toContain('--severity <level>')
    expect(helpBlocks[2]).toContain('--since <iso|duration>')
  })
})
