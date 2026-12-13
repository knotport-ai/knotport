import os from 'node:os'

export const DEV_RUNTIME_ENV_KEYS = 'KNOTPORT_DEV_RUNTIME_ENV_KEYS'
const DEV_MAX_OLD_SPACE_SIZE_ENV = 'KNOTPORT_DEV_MAX_OLD_SPACE_SIZE_MB'
const DEV_PREVIOUS_NODE_OPTIONS = 'KNOTPORT_DEV_PREVIOUS_NODE_OPTIONS'
const DEFAULT_DEV_MAX_OLD_SPACE_SIZE_MB = 4096

const MAX_OLD_SPACE_FLAG_PATTERN = /(?:^|\s)--max[-_]old[-_]space[-_]size(?:=|\s|$)/

// Measured idle electron-vite RSS 4.6GB -> 3.0GB with no HMR or startup regression.
const DEV_THREADS = '4'
const DEV_RUNTIME_DEFAULTS = {
  // mimalloc otherwise keeps freed Rolldown arenas resident for the whole dev session.
  MIMALLOC_PURGE_DELAY: '0',
  ROLLDOWN_WORKER_THREADS: DEV_THREADS,
  RAYON_NUM_THREADS: DEV_THREADS
}

function resolveDevMaxOldSpaceSizeMb(env = process.env) {
  const raw = env[DEV_MAX_OLD_SPACE_SIZE_ENV]?.trim()
  if (!raw || !/^\d+$/.test(raw)) {
    return DEFAULT_DEV_MAX_OLD_SPACE_SIZE_MB
  }
  const parsed = Number.parseInt(raw, 10)
  return parsed > 0 ? parsed : null
}

/** Appends --max-old-space-size for the dev server unless NODE_OPTIONS already configures one. */
export function withDevOldSpaceNodeOptions(
  existingNodeOptions,
  maxOldSpaceSizeMb = DEFAULT_DEV_MAX_OLD_SPACE_SIZE_MB
) {
  if (maxOldSpaceSizeMb === null || !(maxOldSpaceSizeMb > 0)) {
    return existingNodeOptions
  }
  if (
    typeof existingNodeOptions === 'string' &&
    MAX_OLD_SPACE_FLAG_PATTERN.test(existingNodeOptions)
  ) {
    return existingNodeOptions
  }
  const flag = `--max-old-space-size=${Math.floor(maxOldSpaceSizeMb)}`
  const trimmed = existingNodeOptions?.trim()
  return trimmed ? `${trimmed} ${flag}` : flag
}

/** Sizes the dev server's V8 heap and Rolldown runtime; records added keys so Electron drops them. */
export function withDevRolldownRuntimeEnv(env, availableParallelism = os.availableParallelism()) {
  const added = Object.entries(DEV_RUNTIME_DEFAULTS).filter(
    ([key]) =>
      env[key] === undefined &&
      (key === 'MIMALLOC_PURGE_DELAY' || availableParallelism > Number(DEV_THREADS))
  )
  const nextNodeOptions = withDevOldSpaceNodeOptions(
    env.NODE_OPTIONS,
    resolveDevMaxOldSpaceSizeMb(env)
  )
  const changedNodeOptions = nextNodeOptions !== env.NODE_OPTIONS
  if (added.length === 0 && !changedNodeOptions) {
    return env
  }
  const { [DEV_PREVIOUS_NODE_OPTIONS]: _stalePreviousNodeOptions, ...baseEnv } = env
  const addedKeys = added.map(([key]) => key)
  if (changedNodeOptions) {
    addedKeys.push('NODE_OPTIONS')
  }
  return {
    ...baseEnv,
    ...Object.fromEntries(added),
    ...(changedNodeOptions
      ? {
          NODE_OPTIONS: nextNodeOptions,
          ...(env.NODE_OPTIONS !== undefined
            ? { [DEV_PREVIOUS_NODE_OPTIONS]: env.NODE_OPTIONS }
            : {})
        }
      : {}),
    [DEV_RUNTIME_ENV_KEYS]: addedKeys.join(',')
  }
}

/** V8 and Rolldown read these before the renderer server starts; dev Electron's terminals must not inherit them. */
export function removeDevRolldownRuntimeEnv(env) {
  const hadPreviousNodeOptions = Object.hasOwn(env, DEV_PREVIOUS_NODE_OPTIONS)
  const previousNodeOptions = env[DEV_PREVIOUS_NODE_OPTIONS]
  for (const key of (env[DEV_RUNTIME_ENV_KEYS] ?? '').split(',')) {
    if (!key) {
      continue
    }
    if (key === 'NODE_OPTIONS' && hadPreviousNodeOptions) {
      env.NODE_OPTIONS = previousNodeOptions
      continue
    }
    delete env[key]
  }
  delete env[DEV_PREVIOUS_NODE_OPTIONS]
  delete env[DEV_RUNTIME_ENV_KEYS]
}
