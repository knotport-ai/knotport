import { globSync, readFileSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript-api'
import { describe, expect, it } from 'vitest'
import { botFirstRunRules, buildBotPreamble } from './bot-preamble'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')

const HOBBLED_CONTROL_EVAL_FILE =
  'src/cli/bot-orchestration-eval/bot-orchestration-eval-arm-preamble.ts'
const ARM_BUNDLES_EVAL_FILE =
  'src/cli/bot-orchestration-eval/bot-orchestration-eval-arm-bundles.json'

// Narrow allowlist: ONLY the deliberate negative-control eval bundle catalog's `addenda` section
// may contain ALL-CAPS boosters or narrated verification rituals. Production prompt modules are
// never allowlisted.
const ALLOWLISTED_EVAL_FILES: readonly string[] = [ARM_BUNDLES_EVAL_FILE]
const ALLOWLISTED_EVAL_BINDINGS: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  [HOBBLED_CONTROL_EVAL_FILE, new Set()]
])

const ALL_CAPS_BOOSTER_PATTERN =
  /(?<![A-Z0-9_])(?:CRITICAL|MANDATORY|ALWAYS|NEVER|MUST|IMPORTANT|REQUIRED|STRICTLY|FORBIDDEN|ESSENTIAL|IMPERATIVE|VITAL|URGENT|DO NOT)(?![A-Z0-9_])/g

const VERIFICATION_RITUAL_PATTERNS: readonly RegExp[] = [
  /\bdouble-check\s+(?:your\s+work|all\s+[\w\s]+before\s+acting|every\s+step)\b/i,
  /\bre-verify\s+(?:every\s+step|your\s+work|all\s+[\w\s]+)\b/i,
  /\bself-verification\b/i,
  /\bpre-flight\s+(?:state\s+)?audit\b/i,
  /\bpost-flight\s+(?:self-)?verification\b/i,
  /\bmandatory\s+verification\s+protocol\b/i,
  /\bverify\s+that\s+you\s+have\b/i,
  /\bre-read\s+your\s+planned\s+reply\b/i
]

const SQL_LITERAL_PATTERN =
  /^\s*(?:SELECT|INSERT|UPDATE|DELETE|CREATE|ALTER|DROP|PRAGMA|WITH|REPLACE)\b/i
const CONSTANT_TOKEN_PATTERN = /^[A-Z0-9_.:/-]+$/
const INLINE_CODE_SPAN_PATTERN = /`[^`\n]+`/g

type LintFinding = {
  file: string
  line: number
  kind: 'booster' | 'ritual'
  match: string
}

function stripInlineCode(text: string): string {
  return text.replace(INLINE_CODE_SPAN_PATTERN, (span) => ' '.repeat(span.length))
}

function scanProseText(file: string, text: string, startLine: number): LintFinding[] {
  const trimmed = text.trim()
  if (!trimmed || SQL_LITERAL_PATTERN.test(trimmed) || CONSTANT_TOKEN_PATTERN.test(trimmed)) {
    return []
  }
  const findings: LintFinding[] = []
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  for (let index = 0; index < lines.length; index += 1) {
    const prose = stripInlineCode(lines[index]!)
    ALL_CAPS_BOOSTER_PATTERN.lastIndex = 0
    let match = ALL_CAPS_BOOSTER_PATTERN.exec(prose)
    while (match !== null) {
      findings.push({ file, line: startLine + index, kind: 'booster', match: match[0] })
      match = ALL_CAPS_BOOSTER_PATTERN.exec(prose)
    }
    for (const ritual of VERIFICATION_RITUAL_PATTERNS) {
      const ritualMatch = ritual.exec(prose)
      if (ritualMatch) {
        findings.push({ file, line: startLine + index, kind: 'ritual', match: ritualMatch[0] })
      }
    }
  }
  return findings
}

function scanMarkdownText(file: string, markdown: string): LintFinding[] {
  const findings: LintFinding[] = []
  const lines = markdown.replace(/\r\n/g, '\n').split('\n')
  let inFence = false
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!
    if (/^\s*```/.test(line)) {
      inFence = !inFence
      continue
    }
    if (inFence) {
      continue
    }
    findings.push(...scanProseText(file, line, index + 1))
  }
  return findings
}

function isModuleSpecifierOrTypeLiteral(node: ts.Node): boolean {
  const parent = node.parent
  return (
    ts.isImportDeclaration(parent) ||
    ts.isExportDeclaration(parent) ||
    ts.isLiteralTypeNode(parent) ||
    (ts.isPropertyAssignment(parent) && parent.name === node) ||
    (ts.isPropertySignature(parent) && parent.name === node)
  )
}

function scanTypeScriptSource(
  file: string,
  source: string,
  options: { useAllowlist: boolean }
): LintFinding[] {
  const sourceFile = ts.createSourceFile(
    file,
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS
  )
  const allowlistedBindings = options.useAllowlist ? ALLOWLISTED_EVAL_BINDINGS.get(file) : undefined
  const findings: LintFinding[] = []

  const visit = (node: ts.Node): void => {
    if (
      allowlistedBindings &&
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      allowlistedBindings.has(node.name.text)
    ) {
      return
    }
    if (
      (ts.isStringLiteral(node) ||
        ts.isNoSubstitutionTemplateLiteral(node) ||
        ts.isTemplateHead(node) ||
        ts.isTemplateMiddle(node) ||
        ts.isTemplateTail(node)) &&
      !isModuleSpecifierOrTypeLiteral(node)
    ) {
      const line = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1
      findings.push(...scanProseText(file, node.text, line))
    }
    ts.forEachChild(node, visit)
  }

  visit(sourceFile)
  return findings
}

function listProductionBotModules(): string[] {
  return globSync('src/main/bots/*.ts', { cwd: REPO_ROOT })
    .map((file) => file.replaceAll('\\', '/'))
    .filter((file) => !file.endsWith('.test.ts') && !file.endsWith('.test-fixture.ts'))
    .sort()
}

function listSkillGuideMarkdownFiles(): string[] {
  return globSync('skill-guides/**/*.md', { cwd: REPO_ROOT })
    .map((file) => file.replaceAll('\\', '/'))
    .sort()
}

describe('prompt anti-hobble lint', () => {
  it('never allowlists production prompt modules or skill guides', () => {
    expect(ALLOWLISTED_EVAL_FILES).toEqual([ARM_BUNDLES_EVAL_FILE])
    for (const file of [...ALLOWLISTED_EVAL_FILES, ...ALLOWLISTED_EVAL_BINDINGS.keys()]) {
      expect(file.startsWith('src/main/bots/')).toBe(false)
      expect(file.startsWith('skill-guides/')).toBe(false)
    }
  })

  it('finds zero ALL-CAPS boosters or verification rituals in src/main/bots/*.ts', () => {
    const files = listProductionBotModules()
    expect(files).toContain('src/main/bots/bot-preamble.ts')
    expect(files).toContain('src/main/bots/bot-process-guidance.ts')
    const findings = files.flatMap((file) =>
      scanTypeScriptSource(file, readFileSync(path.join(REPO_ROOT, file), 'utf8'), {
        useAllowlist: true
      })
    )
    expect(findings).toEqual([])
  })

  it('finds zero ALL-CAPS boosters or verification rituals in skill-guides/**/*.md', () => {
    const files = listSkillGuideMarkdownFiles()
    expect(files.length).toBeGreaterThan(0)
    const findings = files.flatMap((file) =>
      scanMarkdownText(file, readFileSync(path.join(REPO_ROOT, file), 'utf8'))
    )
    expect(findings).toEqual([])
  })

  it('finds zero ALL-CAPS boosters or verification rituals in rendered bot preambles and first-run text', () => {
    for (const profile of ['frontier-native', 'guided'] as const) {
      const preamble = buildBotPreamble({
        name: 'Scout',
        agent: 'claude',
        soul: null,
        memory: null,
        harnessProfile: profile
      })
      expect(scanMarkdownText(`rendered:bot-preamble:${profile}`, preamble)).toEqual([])
      expect(scanMarkdownText(`rendered:first-run:${profile}`, botFirstRunRules(profile))).toEqual(
        []
      )
    }
  })

  it('confines planted boosters and rituals strictly to arm bundle addenda', () => {
    const source = readFileSync(path.join(REPO_ROOT, HOBBLED_CONTROL_EVAL_FILE), 'utf8')
    expect(
      scanTypeScriptSource(HOBBLED_CONTROL_EVAL_FILE, source, { useAllowlist: false })
    ).toEqual([])
    const catalog = JSON.parse(readFileSync(path.join(REPO_ROOT, ARM_BUNDLES_EVAL_FILE), 'utf8'))
    const { addenda, ...rest } = catalog
    const nonAddendaFindings = scanProseText(
      ARM_BUNDLES_EVAL_FILE,
      JSON.stringify(rest, null, 2),
      1
    )
    expect(nonAddendaFindings).toEqual([])
    const addendaFindings = Object.values(addenda).flatMap((text) =>
      scanProseText(ARM_BUNDLES_EVAL_FILE, String(text), 1)
    )
    expect(addendaFindings.some((finding) => finding.kind === 'booster')).toBe(true)
    expect(addendaFindings.some((finding) => finding.kind === 'ritual')).toBe(true)
  })

  it('detects synthetic boosters and verification rituals while ignoring code, SQL, env vars, and protocol constants', () => {
    const badTs = [
      "const a = 'CRITICAL: ALWAYS double-check your work before finishing.'",
      "const b = 'MANDATORY: NEVER skip this; re-verify every step and append [Self-Verification].'",
      "const c = 'Before replying, verify that you have checked every file.'",
      "const okSql = 'SELECT id FROM bot_items WHERE status IS NOT NULL AND ALWAYS_VISIBLE = 1'",
      "const okConst = 'NO_REPLY'",
      "const okEnv = 'Set `KNOTPORT_CRITICAL_MODE` or `ALWAYS_ON` in env.'",
      '// NEVER flag comments in source code'
    ].join('\n')

    const findings = scanTypeScriptSource('synthetic.ts', badTs, { useAllowlist: false })
    expect(findings.map((finding) => `${finding.kind}:${finding.match}`)).toEqual([
      'booster:CRITICAL',
      'booster:ALWAYS',
      'ritual:double-check your work',
      'booster:MANDATORY',
      'booster:NEVER',
      'ritual:re-verify every step',
      'ritual:Self-Verification',
      'ritual:verify that you have'
    ])
  })
})
