import { expect, it } from 'vitest'
import { WATCHER_IGNORE_DIRS } from '../../../../shared/file-watch/watcher-ignore-dirs'
import {
  buildParcelWatcherIgnoreOptions,
  MACOS_FSEVENTS_EXCLUSION_PATH_LIMIT
} from './filesystem-watcher-ignore'

it('prunes generated components at every depth without hiding similar source names', () => {
  const options = buildParcelWatcherIgnoreOptions(WATCHER_IGNORE_DIRS)
  const ignores = (path: string) =>
    options.ignoreGlobs?.some((pattern) => new RegExp(pattern).test(path))
  for (const directory of [
    'node_modules',
    '.git/objects',
    'out',
    'dist',
    'target',
    '.tmp',
    '.cache',
    '.next',
    'build',
    'DerivedData',
    '.vite',
    '.turbo'
  ]) {
    expect(ignores(`${directory}/artifact`)).toBe(true)
    expect(ignores(`packages/api/${directory}/nested/file`)).toBe(true)
  }
  for (const source of [
    'src/output.ts',
    'packages/build-tools/lib.ts',
    'src/targeting',
    'src/tmp/file.ts'
  ]) {
    expect(ignores(source)).toBe(false)
  }
  if (process.platform === 'darwin') {
    expect(options.ignore).toHaveLength(MACOS_FSEVENTS_EXCLUSION_PATH_LIMIT)
    expect(options.ignore).toEqual(expect.arrayContaining(['node_modules', '.git', 'out']))
  }
})
