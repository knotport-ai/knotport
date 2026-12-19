import { execFileSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { parse as parseYaml } from 'yaml'
import {
  createSchemaValidators,
  validateBenchmarkSuite,
  validateTrackAManifests
} from '../runner/schema-validation.mjs'

const BENCH_ROOT = path.resolve(import.meta.dirname, '..')
const RUN_SCRIPT = path.join(BENCH_ROOT, 'runner', 'run.mjs')
const HARBOR_DIR = path.join(BENCH_ROOT, 'adapters', 'harbor')
const TRACK_A_DIR = path.join(BENCH_ROOT, 'tasks', 'A')

const PINNED_HARBOR_VERSION = '0.30.0'
const PINNED_HARBOR_TAG = 'v0.30.0'
const PINNED_HARBOR_COMMIT = '90994b2f24c3f680e5e51fa583fbdd9ba691a480'

const EXPECTED_MANIFESTS = [
  {
    file: 'terminal-bench-2.yaml',
    id: 'A1.0-terminal-bench-2',
    ref: 'terminal-bench@2.0',
    sourceType: 'registry'
  },
  {
    file: 'swe-bench-pro.yaml',
    id: 'A2.0-swe-bench-pro',
    ref: 'swebenchpro@1.0',
    sourceType: 'registry'
  },
  {
    file: 'osworld-verified.yaml',
    id: 'A3.0-osworld-verified',
    ref: 'adapters/osworld',
    sourceType: 'adapter'
  },
  {
    file: 'tau3-bench.yaml',
    id: 'A4.0-tau3-bench',
    ref: 'adapters/tau3-bench',
    sourceType: 'adapter'
  }
]

const REQUIRED_ARM_IDS = [
  'claude-code',
  'codex-cli',
  'freehand',
  'knotport-frontier-native',
  'knotport-guided'
]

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

describe('KP-Bench Track A Harbor adapter and upstream manifests', () => {
  it('validates all Track A manifests via run.mjs validate alongside Tracks B, C, and D', () => {
    const output = execFileSync(process.execPath, [RUN_SCRIPT, 'validate'], {
      encoding: 'utf8'
    })
    for (const entry of EXPECTED_MANIFESTS) {
      expect(output).toContain(`PASS  ${entry.id}`)
    }
    expect(output).toContain('PASS  B1.0-unhobbling-smoke')
    expect(output).toContain('PASS  C1.0-smoke')
    expect(output).toContain('PASS  D8-perf-contracts')
    expect(output).toContain(', 0 failed.')

    const report = validateBenchmarkSuite({ benchRoot: BENCH_ROOT })
    expect(report.ok).toBe(true)
    expect(report.failedCount).toBe(0)
  })

  it('pins Harbor v0.30.0 consistently across manifests, adapter, Dockerfile, and README', () => {
    const adapterSource = readFileSync(path.join(HARBOR_DIR, 'knotport_agent.py'), 'utf8')
    const dockerfileSource = readFileSync(
      path.join(HARBOR_DIR, 'Dockerfile.knotport-harbor'),
      'utf8'
    )
    const readmeSource = readFileSync(path.join(HARBOR_DIR, 'README.md'), 'utf8')

    expect(adapterSource).toContain(`HARBOR_PINNED_VERSION = "${PINNED_HARBOR_VERSION}"`)
    expect(adapterSource).toContain(`HARBOR_PINNED_TAG = "${PINNED_HARBOR_TAG}"`)
    expect(adapterSource).toContain(`HARBOR_PINNED_COMMIT = "${PINNED_HARBOR_COMMIT}"`)

    expect(dockerfileSource).toContain(`ARG HARBOR_VERSION=${PINNED_HARBOR_VERSION}`)
    expect(dockerfileSource).toContain('ARG NODE_VERSION=24.22.3')
    expect(dockerfileSource).toContain('"-u", "DISPLAY"')
    expect(dockerfileSource).toContain('knotportd-server.js')

    expect(readmeSource).toContain(`harbor==${PINNED_HARBOR_VERSION}`)
    expect(readmeSource).toContain(PINNED_HARBOR_COMMIT)
    expect(readmeSource).toContain('PYTHONPATH=benchmarks/kp-bench/adapters/harbor')
    expect(readmeSource).toContain('knotport_agent:KnotportHarborAgent')

    for (const expected of EXPECTED_MANIFESTS) {
      const manifest = parseYaml(readFileSync(path.join(TRACK_A_DIR, expected.file), 'utf8'))
      expect(manifest.id).toBe(expected.id)
      expect(manifest.track).toBe('A')
      expect(manifest.harbor.version).toBe(PINNED_HARBOR_VERSION)
      expect(manifest.harbor.tag).toBe(PINNED_HARBOR_TAG)
      expect(manifest.harbor.commit).toBe(PINNED_HARBOR_COMMIT)
      expect(manifest.dataset.ref).toBe(expected.ref)
      expect(manifest.dataset.sourceType).toBe(expected.sourceType)
      expect(manifest.arms.map((arm) => arm.id)).toEqual(REQUIRED_ARM_IDS)
      if (expected.file === 'terminal-bench-2.yaml') {
        expect(manifest.harbor.adapterModule).toBe('knotport_agent:KnotportHarborAgent')
        for (const arm of manifest.arms.filter((entry) => entry.kind === 'knotport')) {
          expect(arm.harborAgent).toBe('knotport_agent:KnotportHarborAgent')
          expect(arm.agentKwargs?.skip_install).toBeUndefined()
        }
      }
    }
  })

  it('rejects malformed Track A manifests with mismatched tag, missing Dockerfile, or missing arms', () => {
    const tmpTasks = makeTempDir('kp-track-a-bad-')
    const tmpTrackA = path.join(tmpTasks, 'A')
    mkdirSync(tmpTrackA, { recursive: true })
    cpSync(path.join(TRACK_A_DIR, 'terminal-bench-2.yaml'), path.join(tmpTrackA, 'bad.yaml'))
    const raw = readFileSync(path.join(tmpTrackA, 'bad.yaml'), 'utf8')
      .replace('tag: v0.30.0', 'tag: v0.29.0')
      .replace('Dockerfile.knotport-harbor', 'Dockerfile.missing')
      .replace(/  - id: freehand[\s\S]*?(?=  - id: knotport-frontier-native)/, '')
    writeFileSync(path.join(tmpTrackA, 'bad.yaml'), raw, 'utf8')

    const validators = createSchemaValidators(path.join(BENCH_ROOT, 'schema'))
    const results = validateTrackAManifests({
      benchRoot: BENCH_ROOT,
      tasksDir: tmpTasks,
      validators
    })
    expect(results).toHaveLength(1)
    expect(results[0].ok).toBe(false)
    const combinedErrors = results[0].errors.join('\n')
    expect(combinedErrors).toContain('harbor.tag')
    expect(combinedErrors).toContain('missing Dockerfile')
    expect(combinedErrors).toContain('freehand')
  })

  it('imports knotport_agent:KnotportHarborAgent via PYTHONPATH and passes Python unit tests', () => {
    const importCheck = execFileSync(
      'python3',
      [
        '-B',
        '-c',
        'import importlib; mod = importlib.import_module("knotport_agent"); assert hasattr(mod, "KnotportHarborAgent"); print(mod.KnotportHarborAgent.name())'
      ],
      {
        cwd: BENCH_ROOT,
        env: { ...process.env, PYTHONPATH: HARBOR_DIR },
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe']
      }
    )
    expect(importCheck.trim()).toBe('knotport')

    const testFile = path.join(HARBOR_DIR, 'test_knotport_agent.py')
    const result = execFileSync('python3', ['-B', '-m', 'unittest', '-v', testFile], {
      cwd: BENCH_ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe']
    })
    // python3 -B -m unittest writes test names and OK summary to stderr; exit code 0 guarantees pass.
    expect(typeof result).toBe('string')
  })
})
