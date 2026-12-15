import type { ChildProcess } from 'node:child_process'
import { basename, dirname, join } from 'node:path'
import {
  forkedChildRuntime,
  spawnBundledNodeScript
} from '../../worker-threads/forked-child-runtime'

// Derive the helper name from the executable because app bundles can be renamed.
export function backgroundHelper(executable: string): string {
  const name = `${basename(executable)} Helper`
  return join(dirname(executable), '..', 'Frameworks', `${name}.app`, 'Contents', 'MacOS', name)
}

export function startSpeechChild(runtime: string, cache: string): ChildProcess {
  // Fixed-entry builds ship their own Node. Otherwise use the LSUIElement helper
  // for every start and resume, never the foreground app used by a bare fork().
  const { execPath, env } = forkedChildRuntime({
    ELECTRON_RUN_AS_NODE: '1',
    HOME: process.env.HOME
  })
  return spawnBundledNodeScript(execPath ?? backgroundHelper(process.execPath), {
    modulePath: join(runtime, 'js/speech.cjs'),
    cwd: cache,
    serialization: 'json',
    stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
    env
  })
}
