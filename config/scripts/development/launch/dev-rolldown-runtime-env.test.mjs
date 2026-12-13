import { describe, expect, it } from 'vitest'
import {
  DEV_RUNTIME_ENV_KEYS,
  removeDevRolldownRuntimeEnv,
  withDevOldSpaceNodeOptions,
  withDevRolldownRuntimeEnv
} from './dev-rolldown-runtime-env.mjs'

describe('withDevOldSpaceNodeOptions', () => {
  it('sets --max-old-space-size=4096 when NODE_OPTIONS is absent or blank', () => {
    expect(withDevOldSpaceNodeOptions(undefined)).toBe('--max-old-space-size=4096')
    expect(withDevOldSpaceNodeOptions('   ')).toBe('--max-old-space-size=4096')
  })

  it('appends --max-old-space-size while preserving existing NODE_OPTIONS flags', () => {
    expect(withDevOldSpaceNodeOptions('  --trace-warnings --enable-source-maps  ')).toBe(
      '--trace-warnings --enable-source-maps --max-old-space-size=4096'
    )
    expect(withDevOldSpaceNodeOptions('--trace-warnings', 6144)).toBe(
      '--trace-warnings --max-old-space-size=6144'
    )
  })

  it('respects an existing --max-old-space-size flag in NODE_OPTIONS', () => {
    expect(withDevOldSpaceNodeOptions('--max-old-space-size=8192 --trace-warnings')).toBe(
      '--max-old-space-size=8192 --trace-warnings'
    )
    expect(withDevOldSpaceNodeOptions('--trace-warnings --max-old-space-size 2048')).toBe(
      '--trace-warnings --max-old-space-size 2048'
    )
    expect(withDevOldSpaceNodeOptions('--max_old_space_size=3072')).toBe(
      '--max_old_space_size=3072'
    )
  })
})

describe('withDevRolldownRuntimeEnv and removeDevRolldownRuntimeEnv', () => {
  it('raises dev server old-space size by default and removes added runtime vars before Electron starts', () => {
    const devEnv = withDevRolldownRuntimeEnv({}, 8)
    expect(devEnv).toEqual({
      MIMALLOC_PURGE_DELAY: '0',
      ROLLDOWN_WORKER_THREADS: '4',
      RAYON_NUM_THREADS: '4',
      NODE_OPTIONS: '--max-old-space-size=4096',
      [DEV_RUNTIME_ENV_KEYS]:
        'MIMALLOC_PURGE_DELAY,ROLLDOWN_WORKER_THREADS,RAYON_NUM_THREADS,NODE_OPTIONS'
    })

    removeDevRolldownRuntimeEnv(devEnv)
    expect(devEnv).toEqual({})
  })

  it('honors KNOTPORT_DEV_MAX_OLD_SPACE_SIZE_MB and restores pre-existing NODE_OPTIONS on cleanup', () => {
    const devEnv = withDevRolldownRuntimeEnv(
      {
        NODE_OPTIONS: '--trace-warnings',
        KNOTPORT_DEV_MAX_OLD_SPACE_SIZE_MB: '8192'
      },
      2
    )
    expect(devEnv.NODE_OPTIONS).toBe('--trace-warnings --max-old-space-size=8192')

    removeDevRolldownRuntimeEnv(devEnv)
    expect(devEnv).toEqual({
      NODE_OPTIONS: '--trace-warnings',
      KNOTPORT_DEV_MAX_OLD_SPACE_SIZE_MB: '8192'
    })
  })

  it('keeps caller-provided --max-old-space-size intact across cleanup', () => {
    const devEnv = withDevRolldownRuntimeEnv(
      {
        NODE_OPTIONS: '--trace-warnings --max-old-space-size=12288'
      },
      8
    )
    expect(devEnv.NODE_OPTIONS).toBe('--trace-warnings --max-old-space-size=12288')

    removeDevRolldownRuntimeEnv(devEnv)
    expect(devEnv).toEqual({
      NODE_OPTIONS: '--trace-warnings --max-old-space-size=12288'
    })
  })
})
