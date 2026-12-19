import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import AjvModule from 'ajv'
import { parse as parseYaml } from 'yaml'
import { scanOrchestrationScenarioCatalog } from './eval-scenario-catalog.mjs'
import { loadPriceTable } from './pricing.mjs'

const Ajv = AjvModule.default ?? AjvModule
const DEFAULT_BENCH_ROOT = path.resolve(import.meta.dirname, '..')
const TASK_SPEC_NAMES = new Set(['task.yaml', 'task.yml', 'task.json'])
const SHA256_HEX_PATTERN = /^[0-9a-f]{64}$/
const REQUIRED_TRACK_A_ARM_IDS = [
  'claude-code',
  'codex-cli',
  'freehand',
  'knotport-frontier-native',
  'knotport-guided'
]

function readJson(filePath) {
  return JSON.parse(readFileSync(filePath, 'utf8'))
}

/**
 * Compile Ajv validators for all KP-Bench JSON schemas.
 */
export function createSchemaValidators(schemaDir = path.join(DEFAULT_BENCH_ROOT, 'schema')) {
  const ajv = new Ajv({
    allErrors: true,
    strict: true,
    strictRequired: false,
    allowUnionTypes: true
  })
  const conditionsSchema = readJson(path.join(schemaDir, 'conditions.schema.json'))
  const taskSchema = readJson(path.join(schemaDir, 'task.schema.json'))
  const verdictSchema = readJson(path.join(schemaDir, 'verdict.schema.json'))
  const scorecardSchema = readJson(path.join(schemaDir, 'scorecard.schema.json'))
  const ablationSchemaPath = path.join(schemaDir, 'ablation-manifest.schema.json')
  const ablationSchema = existsSync(ablationSchemaPath) ? readJson(ablationSchemaPath) : null
  const trackASchemaPath = path.join(schemaDir, 'track-a-manifest.schema.json')
  const trackASchema = existsSync(trackASchemaPath) ? readJson(trackASchemaPath) : null
  const armBundleSchemaPath = path.join(schemaDir, 'arm-bundle.schema.json')
  const armBundleSchema = existsSync(armBundleSchemaPath) ? readJson(armBundleSchemaPath) : null
  const taskV2SchemaPath = path.join(schemaDir, 'task-v2.schema.json')
  const taskV2Schema = existsSync(taskV2SchemaPath) ? readJson(taskV2SchemaPath) : null

  ajv.addSchema(conditionsSchema)
  return {
    validateCondition: ajv.compile(conditionsSchema),
    validateTask: ajv.compile(taskSchema),
    validateVerdict: ajv.compile(verdictSchema),
    validateScorecard: ajv.compile(scorecardSchema),
    validateAblationManifest: ablationSchema ? ajv.compile(ablationSchema) : null,
    validateTrackAManifest: trackASchema ? ajv.compile(trackASchema) : null,
    validateArmBundleCatalog: armBundleSchema ? ajv.compile(armBundleSchema) : null,
    validateTaskV2: taskV2Schema ? ajv.compile(taskV2Schema) : null
  }
}

export function formatAjvErrors(errors) {
  if (!Array.isArray(errors) || errors.length === 0) {
    return []
  }
  return errors.map((error) => {
    const location = error.instancePath || '/'
    return `${location}: ${error.message ?? 'schema validation failed'}`
  })
}

/**
 * Compute a deterministic SHA-256 tree digest over every file in a directory.
 * Paths are normalized to POSIX separators and sorted lexicographically.
 */
export function computeDirectoryChecksum(dirPath, { excludeNames = new Set() } = {}) {
  const entries = []

  function walk(currentDir, relativePrefix) {
    const dirents = readdirSync(currentDir, { withFileTypes: true }).toSorted((left, right) =>
      left.name < right.name ? -1 : left.name > right.name ? 1 : 0
    )
    for (const dirent of dirents) {
      if (excludeNames.has(dirent.name)) {
        continue
      }
      const absolutePath = path.join(currentDir, dirent.name)
      const relativePath = relativePrefix
        ? path.posix.join(relativePrefix, dirent.name)
        : dirent.name
      if (dirent.isDirectory()) {
        walk(absolutePath, relativePath)
      } else if (dirent.isFile()) {
        const content = readFileSync(absolutePath)
        const fileHash = createHash('sha256').update(content).digest('hex')
        entries.push({ path: relativePath, sha256: fileHash, bytes: content.byteLength })
      }
    }
  }

  walk(dirPath, '')

  const treeHash = createHash('sha256')
  for (const entry of entries) {
    treeHash.update(`${entry.path}\0${entry.sha256}\0${entry.bytes}\n`)
  }

  return {
    algorithm: 'sha256',
    treeSha256: treeHash.digest('hex'),
    fileCount: entries.length,
    files: entries
  }
}

/**
 * Verify a fixture directory's checksum.json matches its live file tree.
 */
export function verifyFixtureChecksum(fixtureDir) {
  const checksumPath = path.join(fixtureDir, 'checksum.json')
  if (!existsSync(checksumPath)) {
    return { ok: false, errors: [`Missing checksum.json in ${fixtureDir}`] }
  }
  let manifest
  try {
    manifest = readJson(checksumPath)
  } catch (error) {
    return {
      ok: false,
      errors: [`Invalid JSON in ${checksumPath}: ${error.message}`]
    }
  }
  const actual = computeDirectoryChecksum(fixtureDir, {
    excludeNames: new Set(['checksum.json'])
  })
  const errors = []
  if (manifest.treeSha256 !== actual.treeSha256) {
    errors.push(
      `Fixture tree checksum mismatch in ${fixtureDir}: expected ${manifest.treeSha256}, actual ${actual.treeSha256}`
    )
  }
  if (manifest.fileCount !== actual.fileCount) {
    errors.push(
      `Fixture file count mismatch in ${fixtureDir}: expected ${manifest.fileCount}, actual ${actual.fileCount}`
    )
  }
  return { ok: errors.length === 0, errors, expected: manifest, actual }
}

export function loadTaskSpec(filePath) {
  const raw = readFileSync(filePath, 'utf8')
  if (filePath.endsWith('.json')) {
    return JSON.parse(raw)
  }
  return parseYaml(raw)
}

/**
 * Discover all task.yaml / task.yml / task.json files beneath tasksDir.
 */
export function discoverTaskSpecFiles(tasksDir) {
  if (!existsSync(tasksDir)) {
    return []
  }
  const discovered = []

  function walk(currentDir) {
    const dirents = readdirSync(currentDir, { withFileTypes: true }).toSorted((left, right) =>
      left.name < right.name ? -1 : left.name > right.name ? 1 : 0
    )
    for (const dirent of dirents) {
      const fullPath = path.join(currentDir, dirent.name)
      if (dirent.isDirectory()) {
        walk(fullPath)
      } else if (dirent.isFile() && TASK_SPEC_NAMES.has(dirent.name)) {
        discovered.push(fullPath)
      }
    }
  }

  walk(tasksDir)
  return discovered
}

/**
 * Validate a single task specification file and its referenced verifier/fixtures.
 */
export function validateTaskFile(
  taskFilePath,
  { benchRoot = DEFAULT_BENCH_ROOT, validators } = {}
) {
  const activeValidators = validators ?? createSchemaValidators(path.join(benchRoot, 'schema'))
  const errors = []
  let task = null

  try {
    task = loadTaskSpec(taskFilePath)
  } catch (error) {
    return {
      ok: false,
      filePath: taskFilePath,
      taskId: null,
      errors: [`Failed to parse task spec: ${error.message}`],
      task: null
    }
  }

  const schemaValid = activeValidators.validateTask(task)
  if (!schemaValid) {
    errors.push(...formatAjvErrors(activeValidators.validateTask.errors))
  }

  const taskDir = path.dirname(taskFilePath)
  if (task && typeof task === 'object') {
    const trackDir = path.basename(path.dirname(taskDir))
    if (task.track && trackDir && /^[ABCDM][0-9]?$/.test(trackDir) && trackDir !== task.track) {
      errors.push(`Task track "${task.track}" does not match parent track directory "${trackDir}"`)
    }

    if (task.success?.verifier) {
      const verifierPath = path.resolve(taskDir, task.success.verifier)
      if (!existsSync(verifierPath) || !statSync(verifierPath).isFile()) {
        errors.push(`Missing verifier entry script: ${task.success.verifier}`)
      }
      const verifierDir = path.dirname(verifierPath)
      if (
        existsSync(verifierDir) &&
        typeof task.success.verifierSha === 'string' &&
        SHA256_HEX_PATTERN.test(task.success.verifierSha)
      ) {
        const computed = computeDirectoryChecksum(verifierDir)
        if (computed.treeSha256 !== task.success.verifierSha) {
          errors.push(
            `Verifier SHA mismatch: task pins ${task.success.verifierSha}, directory computes ${computed.treeSha256}`
          )
        }
      }
    }

    if (task.fixtures?.repo) {
      const fixtureDir = path.resolve(benchRoot, task.fixtures.repo)
      if (!existsSync(fixtureDir) || !statSync(fixtureDir).isDirectory()) {
        errors.push(`Missing fixture repository directory: ${task.fixtures.repo}`)
      } else {
        const checksumResult = verifyFixtureChecksum(fixtureDir)
        if (!checksumResult.ok) {
          errors.push(...checksumResult.errors)
        }
      }
    }
  }

  return {
    ok: errors.length === 0,
    filePath: taskFilePath,
    taskId: task?.id ?? null,
    errors,
    task
  }
}

/**
 * Validate all tasks, schemas, fixture checksums, and price table under benchRoot.
 */
export function validateBenchmarkSuite({
  benchRoot = DEFAULT_BENCH_ROOT,
  tasksDir = path.join(benchRoot, 'tasks')
} = {}) {
  const validators = createSchemaValidators(path.join(benchRoot, 'schema'))
  const globalErrors = []

  try {
    loadPriceTable(path.join(benchRoot, 'runner', 'prices.jsonc'))
  } catch (error) {
    globalErrors.push(`Price table error: ${error.message}`)
  }

  const taskFiles = discoverTaskSpecFiles(tasksDir)
  const taskResults = []
  const seenIds = new Map()
  const seenCanaries = new Map()

  for (const taskFilePath of taskFiles) {
    const result = validateTaskFile(taskFilePath, { benchRoot, validators })
    const relativePath = path.relative(benchRoot, taskFilePath)

    if (result.task?.id) {
      const previous = seenIds.get(result.task.id)
      if (previous) {
        result.errors.push(`Duplicate task id "${result.task.id}" (already defined in ${previous})`)
        result.ok = false
      } else {
        seenIds.set(result.task.id, relativePath)
      }
    }

    const canary = result.task?.contamination?.canary
    if (canary) {
      const previous = seenCanaries.get(canary)
      if (previous) {
        result.errors.push(
          `Duplicate contamination canary "${canary}" (already used in ${previous})`
        )
        result.ok = false
      } else {
        seenCanaries.set(canary, relativePath)
      }
    }

    taskResults.push({ ...result, relativePath })
  }

  const trackAResults = validateTrackAManifests({ benchRoot, tasksDir, validators })
  const manifestResults = validateTrackBManifests({ benchRoot, tasksDir, validators })
  const allEntries = [...trackAResults, ...taskResults, ...manifestResults]
  const failedTasks = allEntries.filter((result) => !result.ok)
  return {
    ok: globalErrors.length === 0 && failedTasks.length === 0,
    taskCount: allEntries.length,
    passedCount: allEntries.length - failedTasks.length,
    failedCount: failedTasks.length,
    globalErrors,
    tasks: allEntries
  }
}

export function validateTrackAManifests({
  benchRoot = DEFAULT_BENCH_ROOT,
  tasksDir = path.join(benchRoot, 'tasks'),
  validators
} = {}) {
  const trackADir = path.join(tasksDir, 'A')
  if (!existsSync(trackADir) || !validators?.validateTrackAManifest) {
    return []
  }
  const manifestFiles = readdirSync(trackADir, { withFileTypes: true })
    .filter(
      (dirent) =>
        dirent.isFile() &&
        !TASK_SPEC_NAMES.has(dirent.name) &&
        /\.(?:ya?ml|json)$/.test(dirent.name)
    )
    .map((dirent) => path.join(trackADir, dirent.name))
    .toSorted()

  const seenIds = new Map()
  const adapterScriptPath = path.join(benchRoot, 'adapters', 'harbor', 'knotport_agent.py')

  return manifestFiles.map((filePath) => {
    const relativePath = path.relative(benchRoot, filePath)
    const errors = []
    let manifest = null
    try {
      manifest = loadTaskSpec(filePath)
    } catch (error) {
      return {
        ok: false,
        filePath,
        relativePath,
        taskId: null,
        errors: [`Failed to parse Track A manifest: ${error.message}`],
        task: null
      }
    }

    if (!validators.validateTrackAManifest(manifest)) {
      errors.push(...formatAjvErrors(validators.validateTrackAManifest.errors))
    }

    if (manifest && typeof manifest === 'object') {
      if (manifest.id) {
        const previous = seenIds.get(manifest.id)
        if (previous) {
          errors.push(
            `Duplicate Track A manifest id "${manifest.id}" (already defined in ${previous})`
          )
        } else {
          seenIds.set(manifest.id, relativePath)
        }
      }

      if (manifest.harbor) {
        if (
          typeof manifest.harbor.version === 'string' &&
          typeof manifest.harbor.tag === 'string' &&
          manifest.harbor.tag !== `v${manifest.harbor.version}`
        ) {
          errors.push(
            `Track A harbor.tag "${manifest.harbor.tag}" does not match harbor.version "${manifest.harbor.version}"`
          )
        }
        if (typeof manifest.harbor.dockerfile === 'string') {
          const dockerfilePath = path.resolve(benchRoot, manifest.harbor.dockerfile)
          if (!existsSync(dockerfilePath) || !statSync(dockerfilePath).isFile()) {
            errors.push(
              `Track A manifest references missing Dockerfile: ${manifest.harbor.dockerfile}`
            )
          }
        }
        if (!existsSync(adapterScriptPath) || !statSync(adapterScriptPath).isFile()) {
          errors.push('Missing Track A Harbor adapter module: adapters/harbor/knotport_agent.py')
        }
      }

      if (
        manifest.dataset &&
        typeof manifest.dataset.totalTasks === 'number' &&
        typeof manifest.dataset.subset?.size === 'number' &&
        manifest.dataset.subset.size > manifest.dataset.totalTasks
      ) {
        errors.push(
          `Track A subset.size (${manifest.dataset.subset.size}) exceeds dataset.totalTasks (${manifest.dataset.totalTasks})`
        )
      }

      if (Array.isArray(manifest.arms)) {
        const armIds = new Set()
        for (const arm of manifest.arms) {
          if (armIds.has(arm.id)) {
            errors.push(`Duplicate Track A arm id "${arm.id}"`)
          }
          armIds.add(arm.id)
          if (arm.kind === 'knotport') {
            if (!arm.harnessProfile) {
              errors.push(`Track A Knotport arm "${arm.id}" must declare harnessProfile`)
            }
            if (
              manifest.harbor?.adapterModule &&
              arm.harborAgent !== manifest.harbor.adapterModule
            ) {
              errors.push(
                `Track A Knotport arm "${arm.id}" harborAgent "${arm.harborAgent}" does not match harbor.adapterModule "${manifest.harbor.adapterModule}"`
              )
            }
            if (
              arm.agentKwargs?.harness_profile &&
              arm.harnessProfile &&
              arm.agentKwargs.harness_profile !== arm.harnessProfile
            ) {
              errors.push(
                `Track A Knotport arm "${arm.id}" agentKwargs.harness_profile does not match harnessProfile`
              )
            }
          }
        }
        for (const requiredArm of REQUIRED_TRACK_A_ARM_IDS) {
          if (!armIds.has(requiredArm)) {
            errors.push(`Track A manifest is missing required arm "${requiredArm}"`)
          }
        }
      }
    }

    return {
      ok: errors.length === 0,
      filePath,
      relativePath,
      taskId: manifest?.id ?? null,
      errors,
      task: manifest
    }
  })
}

export function validateTrackBManifests({
  benchRoot = DEFAULT_BENCH_ROOT,
  tasksDir = path.join(benchRoot, 'tasks'),
  validators
} = {}) {
  const trackBDir = path.join(tasksDir, 'B')
  if (!existsSync(trackBDir) || !validators?.validateAblationManifest) {
    return []
  }
  const catalog = scanOrchestrationScenarioCatalog()
  const manifestFiles = readdirSync(trackBDir, { withFileTypes: true })
    .filter(
      (dirent) =>
        dirent.isFile() &&
        !TASK_SPEC_NAMES.has(dirent.name) &&
        /\.(?:ya?ml|json)$/.test(dirent.name)
    )
    .map((dirent) => path.join(trackBDir, dirent.name))
    .toSorted()

  return manifestFiles.map((filePath) => {
    const relativePath = path.relative(benchRoot, filePath)
    const errors = []
    let manifest = null
    try {
      manifest = loadTaskSpec(filePath)
    } catch (error) {
      return {
        ok: false,
        filePath,
        relativePath,
        taskId: null,
        errors: [`Failed to parse Track B manifest: ${error.message}`],
        task: null
      }
    }
    if (!validators.validateAblationManifest(manifest)) {
      errors.push(...formatAjvErrors(validators.validateAblationManifest.errors))
    }
    if (manifest && Array.isArray(manifest.tasks)) {
      for (const entry of manifest.tasks) {
        if (entry.kind === 'kp-bench-task') {
          if (!entry.taskPath || !existsSync(path.resolve(benchRoot, entry.taskPath))) {
            errors.push(
              `Track B task "${entry.id}" references missing taskPath "${entry.taskPath}"`
            )
          }
        } else if (entry.kind === 'orchestration-eval') {
          const scenario = catalog.get(entry.scenarioId)
          if (catalog.size > 0 && !scenario) {
            errors.push(
              `Track B task "${entry.id}" references unknown orchestration scenario "${entry.scenarioId}"`
            )
          }
          if (manifest.excludeHeldOut && (entry.heldOut === true || scenario?.heldOut === true)) {
            errors.push(
              `Track B task "${entry.id}" includes heldOut scenario "${entry.scenarioId}" while excludeHeldOut is true`
            )
          }
        }
      }
    }
    return {
      ok: errors.length === 0,
      filePath,
      relativePath,
      taskId: manifest?.id ?? null,
      errors,
      task: manifest
    }
  })
}
