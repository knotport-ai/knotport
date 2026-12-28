// The event inbox's MCP client is loaded only once something subscribes, so the server bundle's own
// ASCII check cannot be relied on to have seen it. This bundles it the same way and checks it alone.
import { join, resolve } from 'node:path'
import { build } from 'esbuild'
import { expect, it } from 'vitest'
import {
  escapeLegalCommentTail,
  findNonAsciiSource,
  KNOTPORTD_BUNDLE_PLUGINS,
  KNOTPORTD_COMMONJS_MODULE_OPTIONS,
  KNOTPORTD_EXTERNAL_MODULES,
  KNOTPORTD_SERVER_BUILD_TARGET
} from './knotportd-entry-build.mjs'

const ROOT = resolve(import.meta.dirname, '../../../..')

it('bundles the event client for the server as ASCII', async () => {
  const { outputFiles, metafile } = await build({
    ...KNOTPORTD_COMMONJS_MODULE_OPTIONS,
    absWorkingDir: ROOT,
    entryPoints: [join(ROOT, 'src/main/mcp-events/mcp-event-session.ts')],
    bundle: true,
    platform: 'node',
    target: KNOTPORTD_SERVER_BUILD_TARGET,
    format: 'cjs',
    external: KNOTPORTD_EXTERNAL_MODULES,
    plugins: KNOTPORTD_BUNDLE_PLUGINS,
    write: false,
    metafile: true,
    minify: true,
    legalComments: 'eof',
    logLevel: 'error'
  })
  const inputs = Object.keys(metafile.inputs)
  expect(inputs.some((input) => input.includes('@modelcontextprotocol/client/'))).toBe(true)
  expect(inputs.filter((input) => input.includes('@modelcontextprotocol/sdk/'))).toEqual([])
  expect(findNonAsciiSource(escapeLegalCommentTail(outputFiles[0].text))).toBeNull()
})
