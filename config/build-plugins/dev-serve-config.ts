import { resolve } from 'node:path'
import type { UserConfig } from 'electron-vite'
import type { BuildEnvironmentOptions, ServerOptions } from 'vite'
import { DEV_RUNTIME_ENV_KEYS } from '../scripts/development/launch/dev-rolldown-runtime-env.mjs'
import { createDevRolldownRuntimeEnvPlugin } from './dev-rolldown-runtime-env'
import { withBundledRendererDev } from './renderer-bundled-dev'

/** Nested worktrees, build outputs, and temp trees otherwise flood dev file watchers and exhaust V8 heap.
 *  Only this checkout's own workspaces/ is skipped: a checkout inside one (Orca's) must still rebuild. */
export function devWatchIgnoredGlobs(repoRoot: string): string[] {
  return [`${repoRoot.replaceAll('\\', '/')}/workspaces/**`, '**/out/**', '**/.tmp/**']
}

export const DEV_WATCH_IGNORED_GLOBS = devWatchIgnoredGlobs(resolve(import.meta.dirname, '../..'))

function appendUniqueWatchItems<T>(existing: T | T[] | undefined, required: readonly T[]): T[] {
  const merged = existing === undefined ? [] : Array.isArray(existing) ? [...existing] : [existing]
  for (const item of required) {
    if (!merged.includes(item)) {
      merged.push(item)
    }
  }
  return merged
}

export function withDevServerWatchExclusions(
  watch?: ServerOptions['watch']
): ServerOptions['watch'] {
  if (watch === null) {
    return null
  }
  return {
    ...watch,
    ignored: appendUniqueWatchItems(watch?.ignored, DEV_WATCH_IGNORED_GLOBS),
    // Bundled dev forwards `exclude` (not `ignored`) to Rolldown's native watcher.
    exclude: appendUniqueWatchItems(watch?.exclude, DEV_WATCH_IGNORED_GLOBS)
  }
}

function withDevBuildWatchExclusions<T extends BuildEnvironmentOptions>(build: T): T {
  const rollupOptions = build.rollupOptions
  const rolldownOptions = build.rolldownOptions
  const nextRollupWatch =
    rollupOptions?.watch === false
      ? false
      : {
          ...rollupOptions?.watch,
          exclude: appendUniqueWatchItems(rollupOptions?.watch?.exclude, DEV_WATCH_IGNORED_GLOBS)
        }
  const nextRolldownWatch =
    rolldownOptions === undefined
      ? undefined
      : rolldownOptions.watch === false
        ? false
        : {
            ...rolldownOptions.watch,
            exclude: appendUniqueWatchItems(rolldownOptions.watch?.exclude, DEV_WATCH_IGNORED_GLOBS)
          }
  return {
    ...build,
    // Keep `build.watch` unset unless watch mode was requested, or non-watch dev builds start watching.
    ...(build.watch
      ? {
          watch: {
            ...build.watch,
            exclude: appendUniqueWatchItems(build.watch.exclude, DEV_WATCH_IGNORED_GLOBS)
          }
        }
      : {}),
    rollupOptions: {
      ...rollupOptions,
      watch: nextRollupWatch
    },
    ...(rolldownOptions !== undefined
      ? {
          rolldownOptions: {
            ...rolldownOptions,
            watch: nextRolldownWatch
          }
        }
      : {})
  }
}

/** Development-server overrides; Electron Vite also uses Vite's build command for the dev main process. */
export function createDevServeConfig(
  config: UserConfig,
  env: NodeJS.ProcessEnv = process.env
): UserConfig {
  // run-electron-vite-dev.mjs probes a per-worktree port and reports it; strict keeps that report true.
  const rendererPort = Number.parseInt(env.KNOTPORT_DEV_RENDERER_PORT ?? '', 10)
  const hasPort = Number.isInteger(rendererPort)
  // Only the dev wrapper sets runtime keys; without them there is nothing to strip.
  const stripsRuntimeEnv = Boolean(env[DEV_RUNTIME_ENV_KEYS])
  return withBundledRendererDev(
    {
      ...config,
      renderer: config.renderer
        ? {
            ...config.renderer,
            server: {
              ...config.renderer.server,
              watch: withDevServerWatchExclusions(config.renderer.server?.watch),
              ...(hasPort ? { port: rendererPort, strictPort: true } : {})
            },
            ...(stripsRuntimeEnv
              ? {
                  plugins: [...(config.renderer.plugins ?? []), createDevRolldownRuntimeEnvPlugin()]
                }
              : {})
          }
        : config.renderer,
      ...(config.preload
        ? {
            preload: {
              ...config.preload,
              build: withDevBuildWatchExclusions(config.preload.build ?? {})
            }
          }
        : {}),
      main: {
        ...config.main,
        build: withDevBuildWatchExclusions({
          ...config.main?.build,
          minify: false,
          sourcemap:
            env.KNOTPORT_DEV_MAIN_SOURCEMAPS === '0' ? false : config.main?.build?.sourcemap
        })
      }
    },
    env
  )
}
