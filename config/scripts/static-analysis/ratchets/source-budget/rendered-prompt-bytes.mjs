import { Buffer } from 'node:buffer'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import process from 'node:process'
import vm from 'node:vm'
import esbuild from 'esbuild'
import { readTrackedSources } from '../../ratchet-baseline/ratchet-baseline.mjs'
import {
  SKILL_CARD_MAX_BYTES,
  findAllCapsBoosters
} from '../../../skills/bundle-generation/skill-card-validation.mjs'

export const RENDERED_BYTES_BASELINE_PATH = 'config/prompt-rendered-bytes-baseline.txt'

export const RENDERED_BYTES_HEADER = [
  '# Rendered UTF-8 byte budgets for bot/worker preambles, compact guides, and skill cards.',
  '# This is a RATCHET: byte counts may only go DOWN. Trim prompts, guides, or cards instead of growing them.',
  '# Prune after shrinking: pnpm check:prompt-budget-ratchet --prune'
]

export const COMPACT_GUIDE_FILES = [
  'skill-guides/knotport-cli.md',
  'skill-guides/knotport-orchestration.md'
]

export const SKILL_CARD_PATH_PATTERN = /^skill-guides\/[^/]+\/cards\/[^/]+\.md$/

const COMPACT_GUIDE_SET = new Set(COMPACT_GUIDE_FILES)
const HARNESS_PROFILES = ['frontier-native', 'guided']
const BOT_PREAMBLE_SOURCE = 'src/main/bots/bot-preamble.ts'
const WORKER_DISPATCH_PREAMBLE_SOURCE =
  'src/main/runtime/orchestration/workers/launch/worker-dispatch-preamble.ts'
const WORKER_PROTOCOL_TEXT_SOURCE =
  'src/main/runtime/orchestration/workers/launch/worker-protocol-text.ts'
const WORKER_PROTOCOL_SOURCE = 'src/main/runtime/orchestration/workers/launch/worker-protocol.ts'

const EXTERNAL_PACKAGES = [
  'electron',
  'node-pty',
  '@parcel/watcher',
  'ssh2',
  '@linear/sdk',
  'original-fs'
]

export function utf8Bytes(text) {
  return Buffer.byteLength(text.replace(/\r\n/g, '\n').replace(/\r/g, '\n'), 'utf8')
}

function loadBundledModule(root, relPath) {
  const fullPath = path.join(root, relPath)
  if (!fs.existsSync(fullPath)) {
    return null
  }
  const result = esbuild.buildSync({
    entryPoints: [fullPath],
    absWorkingDir: root,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    write: false,
    external: EXTERNAL_PACKAGES,
    // Pin platform so rendered byte budgets stay identical across macOS, Linux, and Windows.
    define: { 'process.platform': '"linux"' }
  })
  const output = result.outputFiles[0]
  if (!output) {
    throw new Error(`Failed to bundle ${relPath} for rendered prompt byte measurement.`)
  }
  const mod = { exports: {} }
  const sandboxProcess = {
    platform: 'linux',
    env: {},
    cwd: () => root,
    versions: process.versions
  }
  const wrapper = `(function(require, module, exports, __filename, __dirname, process) {\n${output.text}\n})`
  const fn = vm.runInThisContext(wrapper, { filename: fullPath })
  fn(createRequire(fullPath), mod, mod.exports, fullPath, path.dirname(fullPath), sandboxProcess)
  return mod.exports
}

function isRenderedMarkdownPath(rel) {
  return COMPACT_GUIDE_SET.has(rel) || SKILL_CARD_PATH_PATTERN.test(rel)
}

export function collectRenderedPromptBytes(root = process.cwd()) {
  const counts = new Map()

  const botModule = loadBundledModule(root, BOT_PREAMBLE_SOURCE)
  if (typeof botModule?.buildBotPreamble === 'function') {
    for (const profile of HARNESS_PROFILES) {
      const rendered = botModule.buildBotPreamble({
        name: 'Bot',
        agent: 'claude',
        soul: null,
        memory: null,
        harnessProfile: profile
      })
      counts.set(`rendered:bot-preamble:${profile}`, utf8Bytes(rendered))
    }
  }

  const dispatchModule = loadBundledModule(root, WORKER_DISPATCH_PREAMBLE_SOURCE)
  if (typeof dispatchModule?.buildDispatchPreamble === 'function') {
    for (const profile of HARNESS_PROFILES) {
      const rendered = dispatchModule.buildDispatchPreamble({
        taskId: 'task_budget',
        dispatchId: 'ctx_budget',
        taskSpec: '',
        coordinatorHandle: 'knotport_session_id:coordinator',
        workerHandle: 'knotport_session_id:worker',
        harnessProfile: profile
      })
      counts.set(`rendered:worker-dispatch-preamble:${profile}`, utf8Bytes(rendered))
    }
  }

  const protocolTextModule = loadBundledModule(root, WORKER_PROTOCOL_TEXT_SOURCE)
  if (typeof protocolTextModule?.workerProtocol === 'function') {
    for (const profile of HARNESS_PROFILES) {
      counts.set(
        `rendered:worker-protocol:${profile}`,
        utf8Bytes(protocolTextModule.workerProtocol(profile))
      )
    }
  } else {
    const protocolModule = loadBundledModule(root, WORKER_PROTOCOL_SOURCE)
    if (typeof protocolModule?.WORKER_PROTOCOL === 'string') {
      counts.set('rendered:worker-protocol:guided', utf8Bytes(protocolModule.WORKER_PROTOCOL))
    }
  }

  for (const [rel, text] of readTrackedSources(root, ['skill-guides'], isRenderedMarkdownPath)) {
    const bytes = utf8Bytes(text)
    if (bytes > 0) {
      counts.set(rel, bytes)
    }
  }

  return counts
}

export function lintSkillCards(root = process.cwd()) {
  const errors = []
  for (const [rel, text] of readTrackedSources(root, ['skill-guides'], (file) =>
    SKILL_CARD_PATH_PATTERN.test(file)
  )) {
    const bytes = utf8Bytes(text)
    if (bytes > SKILL_CARD_MAX_BYTES) {
      errors.push(
        `${rel}: ${bytes} bytes exceeds the ${SKILL_CARD_MAX_BYTES}-byte skill card ceiling.`
      )
    }
    const boosters = findAllCapsBoosters(text)
    if (boosters.length > 0) {
      const details = boosters.map(({ line, token }) => `line ${line}: "${token}"`).join(', ')
      errors.push(`${rel}: forbidden ALL-CAPS booster(s) found (${details}).`)
    }
  }
  return errors
}

export { SKILL_CARD_MAX_BYTES, findAllCapsBoosters }
