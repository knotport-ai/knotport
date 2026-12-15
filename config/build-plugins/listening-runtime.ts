import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

// Keep the Swift executable and Node bindings outside the renderer and the main JS graph.
export function listeningRuntimePlugin() {
  return {
    name: 'listening-runtime',
    async writeBundle(): Promise<void> {
      if (process.platform === 'darwin') {
        await promisify(execFile)(process.execPath, ['native/listening/build.mjs'])
      }
    }
  }
}
