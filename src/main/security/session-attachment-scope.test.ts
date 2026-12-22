import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import type { AgentJournalMessageItem } from '../../shared/agent-session/journal/agent-session-journal-types'
import {
  ensureSessionAttachmentScopeDir,
  resolveSandboxSessionScope,
  materializeSessionScopedAttachmentPath,
  scopeMessageAttachmentsForSession
} from './session-attachment-scope'
import { wrapAgentSpawnWithWorkspaceSandbox } from './universal-agent-sandbox'
import { prepareWorkspaceSandbox } from './workspace-sandbox-guard'
import { resolveKnotportGuardBinary } from './knotport-guard-bridge'
import { recordedSessionReadScope, sessionScopeAllows } from './session-read-scope'
import {
  hasUnsupportedOpenAiDotsAttachment,
  rejectOpenAiDotsDispatch
} from '../openai-dots/openai-dots-session-types'
import { hardenForThisTest } from './nightly-hardening.test-fixture'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

beforeAll(async () => {
  await prepareWorkspaceSandbox(process.platform, makeTempDir('sandbox-shims-'))
})

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) {
      rmSync(dir, { recursive: true, force: true })
    }
  }
})

describe('session-attachment-scope', () => {
  it('materializes staged attachments per session across multiple turns without mutating source items', () => {
    const userData = makeTempDir('kp-attach-scope-ud-')
    const uploadA = '11111111-1111-4111-8111-111111111111'
    const uploadB = '22222222-2222-4222-8222-222222222222'
    const srcA = join(userData, 'agent-session-attachments', uploadA, 'turn1.png')
    const srcB = join(userData, 'agent-session-attachments', uploadB, 'turn 2 report.txt')
    mkdirSync(dirname(srcA), { recursive: true })
    mkdirSync(dirname(srcB), { recursive: true })
    writeFileSync(srcA, Buffer.from([0x89, 0x50, 0x4e, 0x47]))
    writeFileSync(srcB, 'synthetic-turn2-content')

    const body: AgentJournalMessageItem = {
      kind: 'message',
      role: 'user',
      blocks: [
        { type: 'text', text: `Inspect @"${srcB}"` },
        { type: 'image-ref', path: srcA }
      ]
    }

    const scoped = scopeMessageAttachmentsForSession('session-alpha', body, userData)
    expect(scoped).not.toBe(body)
    // Original journal item remains untouched.
    expect(body.blocks[1]).toEqual({ type: 'image-ref', path: srcA })
    expect(scoped.blocks[1]).toEqual({
      type: 'image-ref',
      path: join(userData, 'agent-session-attachments-scope', 'session-alpha', uploadA, 'turn1.png')
    })
    expect(scoped.blocks[0]).toEqual({
      type: 'text',
      text: `Inspect @"${join(userData, 'agent-session-attachments-scope', 'session-alpha', uploadB, 'turn 2 report.txt')}"`
    })
    // Outside paths are never copied or rewritten.
    const outside = join(userData, 'knotport-runtime.json')
    writeFileSync(outside, '{"secret":true}')
    expect(materializeSessionScopedAttachmentPath('session-alpha', outside, userData)).toBe(outside)
  })

  it('a cwd inside a sibling bot home never conveys a write grant', () => {
    const cwd = '/home/test/.knotport/bots/sibling'
    expect(resolveSandboxSessionScope({ cwd }, {}).botHomeDir).toBeNull()
    expect(
      resolveSandboxSessionScope({ cwd, botHomeDir: '/home/test/.knotport/bots/own' }, {})
        .botHomeDir
    ).toBe('/home/test/.knotport/bots/own')
    expect(
      resolveSandboxSessionScope({ botHomeDir: cwd, actsFor: 'non_owner' }, {}).botHomeDir
    ).toBeNull()
  })

  it.skipIf(process.platform !== 'darwin' || !resolveKnotportGuardBinary())(
    'under Nightly hardening, blocks a non-owner from reading its registered bot home through Seatbelt or a host file request',
    async () => {
      hardenForThisTest()
      const root = makeTempDir('kp-non-owner-bot-home-')
      const botHomeDir = join(root, 'profile', 'bots', 'fixture')
      const conversation = join(root, 'conversation')
      const soul = join(botHomeDir, 'SOUL.md')
      mkdirSync(botHomeDir, { recursive: true })
      mkdirSync(conversation)
      writeFileSync(soul, 'Private bot instructions')
      const sessionId = 'restricted-bot-home-fixture'
      const wrapped = wrapAgentSpawnWithWorkspaceSandbox({
        command: '/bin/cat',
        args: [soul],
        cwd: conversation,
        botHomeDir,
        botHomes: [botHomeDir],
        homeDir: root,
        env: { PATH: '/usr/bin:/bin', HOME: root },
        ownerControlSocketPath: null,
        actsFor: 'non_owner',
        sessionId
      })
      expect(wrapped.sandboxed).toBe(true)
      const result = spawnSync(wrapped.command, wrapped.args, {
        env: wrapped.env,
        encoding: 'utf8'
      })
      expect(result.status).toBe(1)
      expect(result.stdout).toBe('')
      const scope = recordedSessionReadScope(sessionId)
      expect(scope?.kind).toBe('roots')
      expect(await sessionScopeAllows(scope!, soul)).toBe(false)
    }
  )

  it('flags image-ref and staged file attachments as unsupported for text-only OpenAI Dots adapter', () => {
    expect(
      hasUnsupportedOpenAiDotsAttachment({
        kind: 'message',
        role: 'user',
        blocks: [
          { type: 'text', text: 'Look at this' },
          { type: 'image-ref', path: '/tmp/a.png' }
        ]
      })
    ).toBe(true)
    expect(
      hasUnsupportedOpenAiDotsAttachment({
        kind: 'message',
        role: 'user',
        blocks: [{ type: 'text', text: 'Read /tmp/agent-session-attachments/uuid/report.txt' }]
      })
    ).toBe(true)
    expect(
      hasUnsupportedOpenAiDotsAttachment({
        kind: 'message',
        role: 'user',
        blocks: [{ type: 'text', text: 'Plain text prompt' }]
      })
    ).toBe(false)
    const rejection = rejectOpenAiDotsDispatch('attachmentInvalid', {
      attachment: { reason: 'unsupportedType' }
    })
    expect(rejection.state).toBe('rejected')
    expect(rejection.reason).toBeTruthy()
  })

  it.skipIf(process.platform !== 'darwin' || !resolveKnotportGuardBinary())(
    'enforces per-session attachment isolation and bot-cwd access under macOS Seatbelt across turns',
    () => {
      // Place synthetic home & userData under /var/tmp (NOT in Seatbelt system_read_roots, and outside real ~/.knotport).
      const synthRoot = mkdtempSync(join('/var/tmp', 'kp-scope-home-'))
      tempDirs.push(synthRoot)
      const synthUserData = join(synthRoot, 'Library', 'Application Support', 'Knotport Test')
      const synthBotA = join(synthRoot, '.knotport', 'bots', 'scope-bot-a')
      const synthBotB = join(synthRoot, '.knotport', 'bots', 'scope-bot-b')
      mkdirSync(synthUserData, { recursive: true })
      mkdirSync(synthBotA, { recursive: true })
      mkdirSync(synthBotB, { recursive: true })
      writeFileSync(join(synthBotB, 'secret.txt'), 'bot-b-only')
      writeFileSync(join(synthUserData, 'knotport-runtime.json'), '{"authToken":"secret"}')

      const upload1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
      const upload2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
      const src1 = join(synthUserData, 'agent-session-attachments', upload1, 't1.png')
      mkdirSync(dirname(src1), { recursive: true })
      writeFileSync(src1, 'SYNTH_TURN_1_TOKEN')

      // Spawn policy for Session A (bot A cwd, KNOTPORT_SESSION_ID=session-a).
      const wrappedA = wrapAgentSpawnWithWorkspaceSandbox({
        command: process.execPath,
        args: ['-e', 'process.exit(0)'],
        cwd: synthBotA,
        botHomeDir: synthBotA,
        homeDir: synthRoot,
        env: {
          PATH: process.env.PATH ?? '/usr/bin:/bin',
          HOME: synthRoot,
          KNOTPORT_SESSION_ID: 'session-a',
          KNOTPORT_USER_DATA_PATH: synthUserData
        },
        workspaceSandboxEnabled: true
      })
      expect(wrappedA.sandboxed).toBe(true)
      expect(wrappedA.readableRoots).toContain(
        ensureSessionAttachmentScopeDir(synthUserData, 'session-a')
      )

      const scoped1 = materializeSessionScopedAttachmentPath('session-a', src1, synthUserData)
      // Simulate Turn 2 arriving AFTER Session A's Seatbelt policy was already generated.
      const src2 = join(synthUserData, 'agent-session-attachments', upload2, 't2.png')
      mkdirSync(dirname(src2), { recursive: true })
      writeFileSync(src2, 'SYNTH_TURN_2_TOKEN')
      const scoped2 = materializeSessionScopedAttachmentPath('session-a', src2, synthUserData)

      const policyA = wrappedA.sandboxPolicyJson!
      const guardBin = wrappedA.guardBinaryPath!
      const probeScript = `
        const fs = require('fs');
        const out = {
          cwd: process.cwd(),
          t1: fs.readFileSync(${JSON.stringify(scoped1)}, 'utf8'),
          t2: fs.readFileSync(${JSON.stringify(scoped2)}, 'utf8'),
          rawDenied: false,
          profileDenied: false,
          siblingBotDenied: false
        };
        try { fs.readFileSync(${JSON.stringify(src1)}); } catch (e) { out.rawDenied = e.code === 'EPERM'; }
        try { fs.readFileSync(${JSON.stringify(join(synthUserData, 'knotport-runtime.json'))}); } catch (e) { out.profileDenied = e.code === 'EPERM'; }
        try { fs.readFileSync(${JSON.stringify(join(synthBotB, 'secret.txt'))}); } catch (e) { out.siblingBotDenied = e.code === 'EPERM'; }
        console.log(JSON.stringify(out));
      `
      const stdoutA = execFileSync(
        guardBin,
        ['exec', '--policy-json', policyA, '--', process.execPath, '-e', probeScript],
        { cwd: synthBotA, encoding: 'utf8', stdio: 'pipe' }
      )
      const resA = JSON.parse(stdoutA.trim())
      expect(resA.cwd).toBe(`/private${synthBotA}`)
      expect(resA.t1).toBe('SYNTH_TURN_1_TOKEN')
      expect(resA.t2).toBe('SYNTH_TURN_2_TOKEN')
      expect(resA.rawDenied).toBe(true)
      expect(resA.profileDenied).toBe(true)
      expect(resA.siblingBotDenied).toBe(true)

      // Sibling Session B MUST get EPERM when trying to read Session A's scoped attachment.
      const wrappedB = wrapAgentSpawnWithWorkspaceSandbox({
        command: process.execPath,
        args: ['-e', 'process.exit(0)'],
        cwd: synthBotB,
        botHomeDir: synthBotB,
        homeDir: synthRoot,
        env: {
          PATH: process.env.PATH ?? '/usr/bin:/bin',
          HOME: synthRoot,
          KNOTPORT_SESSION_ID: 'session-b',
          KNOTPORT_USER_DATA_PATH: synthUserData
        },
        workspaceSandboxEnabled: true
      })
      const stdoutB = execFileSync(
        guardBin,
        [
          'exec',
          '--policy-json',
          wrappedB.sandboxPolicyJson!,
          '--',
          process.execPath,
          '-e',
          `const fs = require('fs'); let code = 'OK'; try { fs.readFileSync(${JSON.stringify(scoped1)}); } catch (e) { code = e.code; } console.log(code);`
        ],
        { cwd: synthBotB, encoding: 'utf8', stdio: 'pipe' }
      )
      expect(stdoutB.trim()).toBe('EPERM')
    }
  )
})
