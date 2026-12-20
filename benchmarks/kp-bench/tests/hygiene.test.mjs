import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  DEFAULT_HYGIENE_ALLOWLIST,
  HELD_OUT_MANIFEST_RELATIVE,
  checkHeldOutCanaries,
  checkHygieneText,
  parseDenylist,
  scanDirectoryForHygiene,
  scanTextForCanaries
} from '../runner/check-hygiene.mjs'

const BENCH_ROOT = path.resolve(import.meta.dirname, '..')
const HYGIENE_SCRIPT = path.join(BENCH_ROOT, 'runner', 'check-hygiene.mjs')

const tempDirs = []

function makeTempDir(prefix) {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop(), { recursive: true, force: true })
  }
})

describe('KP-Bench public hygiene grep gate', () => {
  it('passes cleanly on the entire in-repo benchmarks/kp-bench directory', () => {
    const report = scanDirectoryForHygiene({ rootDir: BENCH_ROOT })
    expect(report.filesScanned).toBeGreaterThan(50)
    expect(report.findings).toEqual([])
    expect(report.ok).toBe(true)

    const cliOut = execFileSync(process.execPath, [HYGIENE_SCRIPT], { encoding: 'utf8' })
    expect(cliOut).toContain('KP-Bench hygiene gate passed:')
    expect(cliOut).toContain('0 findings.')
  })

  it('flags CJK text, real user paths, real emails, secrets, account IDs, and plan labels', () => {
    const dir = makeTempDir('kp-hygiene-dirty-')
    mkdirSync(path.join(dir, 'docs'), { recursive: true })

    // Dynamically construct sensitive test strings so this test file itself stays clean.
    const cjkSample = String.fromCharCode(0x4e2d, 0x6587, 0x6d4b, 0x8bd5)
    const macUserPath = ['', 'Users', 'jdoe', 'workspace'].join('/')
    const linuxUserPath = ['', 'home', 'jdoe', 'repo'].join('/')
    const realEmail = ['engineer', 'real-company.io'].join('@')
    const syntheticEmail = ['kp-bench', 'example.invalid'].join('@')
    const ghToken = ['ghp', '1234567890abcdefghij123456'].join('_')
    const pemHeader = ['BEGIN', 'RSA', 'PRIVATE', 'KEY'].join(' ')
    const awsArn = ['arn', 'aws', 'iam', '', '123456789012', 'role/bench'].join(':')
    const workPackageLabel = `WP ${3}.${2}`
    const phaseLabel = `Phase ${2}`

    writeFileSync(
      path.join(dir, 'docs', 'dirty.md'),
      [
        `Line 1: ${cjkSample}`,
        `Line 2: ${macUserPath}`,
        `Line 3: ${linuxUserPath}`,
        `Line 4: ${realEmail}`,
        `Line 5: ${syntheticEmail}`,
        `Line 6: ${ghToken}`,
        `Line 7: -----${pemHeader}-----`,
        `Line 8: ${awsArn}`,
        `Line 9: planned in ${workPackageLabel}`,
        `Line 10: lands in ${phaseLabel}`
      ].join('\n'),
      'utf8'
    )

    const report = scanDirectoryForHygiene({ rootDir: dir, allowlist: [] })
    expect(report.ok).toBe(false)

    const rules = new Set(report.findings.map((finding) => finding.rule))
    expect(rules.has('cjk-text')).toBe(true)
    expect(rules.has('absolute-user-path')).toBe(true)
    expect(rules.has('email-address')).toBe(true)
    expect(rules.has('secret-or-token')).toBe(true)
    expect(rules.has('private-account-id')).toBe(true)
    expect(rules.has('internal-plan-label')).toBe(true)
    expect(report.findings.some((finding) => finding.match === workPackageLabel)).toBe(true)
    expect(report.findings.some((finding) => finding.match === phaseLabel)).toBe(true)

    // RFC 2606 / RFC 6761 synthetic email must NOT be flagged.
    expect(report.findings.some((finding) => finding.match === syntheticEmail)).toBe(false)
    // Real email MUST be flagged.
    expect(report.findings.some((finding) => finding.match === realEmail)).toBe(true)
  })

  it('scopes allowlist entries strictly to the exact file, rule, and synthetic fixture literal', () => {
    const allowlistedLiteral = ['ghp', 'abcdefghijklmnopqrstuvwxyz0123'].join('_')
    const otherSecret = ['ghp', '999999999999999999999999999999'].join('_')

    // Exact allowlisted fixture in tests/track-c3.test.mjs passes.
    expect(
      checkHygieneText({
        relativePath: 'tests/track-c3.test.mjs',
        text: `const synthetic = "${allowlistedLiteral}"`,
        allowlist: DEFAULT_HYGIENE_ALLOWLIST
      })
    ).toEqual([])

    // A non-allowlisted secret in the same file still fails.
    const leakInSameFile = checkHygieneText({
      relativePath: 'tests/track-c3.test.mjs',
      text: `const real = "${otherSecret}"`,
      allowlist: DEFAULT_HYGIENE_ALLOWLIST
    })
    expect(leakInSameFile).toHaveLength(1)
    expect(leakInSameFile[0].rule).toBe('secret-or-token')

    // The allowlisted literal copied into a different file still fails.
    const copiedToReadme = checkHygieneText({
      relativePath: 'README.md',
      text: `token=${allowlistedLiteral}`,
      allowlist: DEFAULT_HYGIENE_ALLOWLIST
    })
    expect(copiedToReadme).toHaveLength(1)
    expect(copiedToReadme[0].rule).toBe('secret-or-token')
  })

  it('reads private terms only from an optional local denylist file', () => {
    const dir = makeTempDir('kp-hygiene-denylist-')
    const benchDir = path.join(dir, 'bench')
    mkdirSync(benchDir, { recursive: true })
    writeFileSync(
      path.join(benchDir, 'notes.md'),
      'Launched from internal-codename-example during setup.\nUnrelated internal-codename-examples line.\n',
      'utf8'
    )
    const denylistPath = path.join(dir, 'denylist.txt')
    writeFileSync(denylistPath, '# local private terms\n\ninternal-codename-example\n', 'utf8')

    expect(parseDenylist('# comment\n term-one \n\nterm.two # trailing\n')).toEqual([
      'term-one',
      'term.two'
    ])
    expect(scanDirectoryForHygiene({ rootDir: benchDir }).ok).toBe(true)

    const report = scanDirectoryForHygiene({
      rootDir: benchDir,
      denylist: parseDenylist('internal-codename-example')
    })
    expect(report.findings).toEqual([
      expect.objectContaining({
        file: 'notes.md',
        line: 1,
        rule: 'private-denylist',
        match: 'internal-codename-example'
      })
    ])

    const runCli = (args, env) => {
      try {
        execFileSync(process.execPath, [HYGIENE_SCRIPT, '--root', benchDir, '--json', ...args], {
          encoding: 'utf8',
          env: { ...process.env, ...env }
        })
        return { status: 0 }
      } catch (error) {
        return { status: error.status, report: JSON.parse(error.stdout) }
      }
    }
    expect(runCli(['--denylist', denylistPath], {}).status).toBe(1)
    const viaEnv = runCli([], { KP_BENCH_HYGIENE_DENYLIST: denylistPath })
    expect(viaEnv.status).toBe(1)
    expect(viaEnv.report.findings.map((finding) => finding.rule)).toEqual(['private-denylist'])
    expect(runCli([], { KP_BENCH_HYGIENE_DENYLIST: '' }).status).toBe(0)
  })

  it('verifies held-out template hashes and detects leaked contamination canaries', () => {
    const realReport = checkHeldOutCanaries({ rootDir: BENCH_ROOT })
    expect(realReport.ok).toBe(true)
    expect(realReport.canariesChecked).toBe(6)
    expect(realReport.findings).toEqual([])

    const dir = makeTempDir('kp-hygiene-canary-')
    const b2Dir = path.join(dir, 'tasks', 'B2')
    const heldOutTaskRel = 'tasks/B2/B2.1-5-held-out-sample/task-v2.yaml'
    mkdirSync(path.dirname(path.join(dir, heldOutTaskRel)), { recursive: true })
    const templateContent = 'schemaVersion: 2\nid: B2.1-5-held-out-sample\nheldOut: true\n'
    writeFileSync(path.join(dir, heldOutTaskRel), templateContent, 'utf8')
    const sha = createHash('sha256').update(templateContent).digest('hex')
    // Construct synthetic canary dynamically so this test file never carries a literal canary.
    const canary = ['KPBENCH', 'V2', 'CANARY', 'H1', 'DEADBEEF'].join('-')

    writeFileSync(
      path.join(dir, HELD_OUT_MANIFEST_RELATIVE),
      `${JSON.stringify(
        {
          schemaVersion: 1,
          templates: [
            {
              code: 'H-1',
              taskId: 'B2.1-5-held-out-sample',
              relativePath: heldOutTaskRel,
              templateSha256: sha,
              canary
            }
          ]
        },
        null,
        2
      )}\n`,
      'utf8'
    )

    expect(checkHeldOutCanaries({ rootDir: dir })).toEqual({
      ok: true,
      canariesChecked: 1,
      findings: []
    })
    expect(scanTextForCanaries(`clean text ${canary} end`, [canary])).toEqual([canary])

    // Leak the canary into a public doc and verify detection.
    writeFileSync(path.join(b2Dir, 'leaked.md'), `Accidentally copied ${canary} here.\n`, 'utf8')
    const leaked = checkHeldOutCanaries({ rootDir: dir })
    expect(leaked.ok).toBe(false)
    expect(leaked.findings).toEqual([
      expect.objectContaining({
        file: 'tasks/B2/leaked.md',
        line: 1,
        rule: 'held-out-canary',
        match: canary
      })
    ])

    // Tamper with the template content without updating its hash.
    rmSync(path.join(b2Dir, 'leaked.md'))
    writeFileSync(path.join(dir, heldOutTaskRel), `${templateContent}# modified\n`, 'utf8')
    const tampered = checkHeldOutCanaries({ rootDir: dir })
    expect(tampered.ok).toBe(false)
    expect(tampered.findings.map((f) => f.rule)).toContain('held-out-template-integrity')
  })
})
