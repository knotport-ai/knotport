import { build } from 'esbuild'
import { join } from 'node:path'
import { KNOTPORTD_LINEAR_SDK_ENTRY } from '../../../../src/shared/remote-runtime/knotportd-distribution/knotportd-artifacts.ts'
import { KNOTPORTD_SERVER_BUILD_TARGET } from './knotportd-entry-build.mjs'

// Bundle @linear/sdk into one CJS file for lazy require: copying would expose chunk names that change each release.
export async function stageKnotportdLinearSdk(root, outputDir) {
  await build({
    stdin: {
      contents: "module.exports = require('@linear/sdk')",
      resolveDir: root,
      sourcefile: 'knotportd-linear-sdk-entry.js'
    },
    bundle: true,
    platform: 'node',
    target: KNOTPORTD_SERVER_BUILD_TARGET,
    format: 'cjs',
    outfile: join(outputDir, KNOTPORTD_LINEAR_SDK_ENTRY),
    minify: true,
    sourcemap: false,
    logLevel: 'error'
  })
}
