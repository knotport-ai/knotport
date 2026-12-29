import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseAllDocuments } from 'yaml'
import { collectPathAliases, pathAliasesOf } from '../module-requests/tsconfig-path-aliases.mjs'
import { assessMcpClientBoundary, collectMcpBoundarySources } from './check-mcp-client-boundary.mjs'

const ROOT = resolve(import.meta.dirname, '../../../..')

const read = (file) => readFileSync(resolve(ROOT, file), 'utf8')

describe('the v2 MCP client boundary', () => {
  it.each([
    ['src/renderer/src/store/events.ts', `import { Client } from '@modelcontextprotocol/client'`],
    ['src/cli/events.ts', `const { Client } = await import('@modelcontextprotocol/client')`],
    ['src/shared/mcp-servers/client.ts', `export * from '@modelcontextprotocol/core'`],
    ['src/main/mcp-hub/hub.ts', `import type { X } from '@modelcontextprotocol/client/ext/events'`],
    ['src/main/mcp-servers/other.ts', `require('@modelcontextprotocol/server')`],
    ['src/cli/other.ts', `import { x } from '../main/mcp-events/mcp-event-types'`],
    ['src/renderer/src/a/b.ts', `import '../../../main/mcp-events/mcp-event-inbox'`],
    ['src/renderer/src/panel.tsx', `import { Client } from '@modelcontextprotocol/client'; <p />`],
    [
      'src/renderer/src/panel.jsx',
      `const x = <p />; import('../../main/mcp-events/mcp-event-types')`
    ],
    ['tests/kit.ts', `import '../node_modules/@modelcontextprotocol/client/dist/index.mjs'`],
    ['src/main/mcp-events/bad.ts', `import { Client } from '@modelcontextprotocol/sdk/client'`]
  ])('refuses %s', (file, contents) => {
    expect(assessMcpClientBoundary([[file, contents]])).toEqual([expect.stringContaining(file)])
  })

  it.each([
    ['src/main/mcp-events/mcp-event-session.ts', `import '@modelcontextprotocol/client'`],
    ['src/main/mcp-hub/hub.ts', `import '@modelcontextprotocol/sdk/client/index.js'`],
    ['src/main/runtime/runtime.ts', `import '../mcp-events/mcp-events-runtime'`],
    ['src/cli/notes.ts', `// '@modelcontextprotocol/client' stays in src/main/mcp-events`]
  ])('allows %s', (file, contents) => {
    expect(assessMcpClientBoundary([[file, contents]])).toEqual([])
  })

  describe('through the names tsconfig files give to folders', () => {
    const aliases = [
      ...pathAliasesOf(
        'config/tsconfig.web.json',
        `{
          // Comments and a trailing comma are allowed here.
          "compilerOptions": { "paths": { "@/*": ["../src/renderer/src/*"], } }
        }`
      ),
      ...pathAliasesOf(
        'mobile/tsconfig.json',
        JSON.stringify({
          compilerOptions: {
            baseUrl: './src',
            paths: {
              '@host/*': ['./elsewhere/*', '../../src/*'],
              '@inbox': ['../../src/main/mcp-events/mcp-event-inbox.ts'],
              '@events/*.js': ['../../src/main/mcp-events/*.ts'],
              'event-client': ['../../node_modules/@modelcontextprotocol/client']
            }
          }
        })
      )
    ]

    it.each([
      ['src/renderer/src/a.tsx', `import '@/../../main/mcp-events/mcp-event-types'`],
      ['mobile/src/a.ts', `import type { X } from '@host/main/mcp-events/mcp-event-types'`],
      ['mobile/src/a.ts', `export * from '@inbox'`],
      ['mobile/src/a.jsx', `const x = await import('@events/mcp-event-types.js')`],
      ['mobile/src/a.ts', `import { Client } from 'event-client'`],
      ['src/main/hub.ts', `require('event-client')`]
    ])('refuses it in %s: %s', (file, contents) => {
      expect(assessMcpClientBoundary([[file, contents]], aliases)).toEqual([
        expect.stringContaining(file)
      ])
    })

    it.each([
      ['src/renderer/src/a.tsx', `import '@/store/mcp-events/mcp-event-types'`],
      ['mobile/src/a.ts', `import '@host/shared/mcp-servers/mcp-servers'`],
      ['mobile/src/a.ts', `import '@inbox/other'`],
      ['src/main/a.ts', `import '@inbox'`]
    ])('allows others in %s: %s', (file, contents) => {
      expect(assessMcpClientBoundary([[file, contents]], aliases)).toEqual([])
    })

    it('knows the ones this repository has', () => {
      const own = collectPathAliases(ROOT)
      expect(own).toContainEqual({ prefix: '@/', suffix: '', target: 'src/renderer/src/*' })
      expect(own).toContainEqual({ prefix: '@renderer/', suffix: '', target: 'src/renderer/src/*' })
      expect(own).toContainEqual({ prefix: '@knotport/test-host/', suffix: '', target: 'src/*' })
    })
  })

  it('holds across the repository', () => {
    const sources = collectMcpBoundarySources(ROOT)
    expect(sources.some(([file]) => file.startsWith('src/main/mcp-events/'))).toBe(true)
    expect(sources.some(([file]) => file.endsWith('.tsx'))).toBe(true)
    expect(assessMcpClientBoundary(sources, collectPathAliases(ROOT))).toEqual([])
  })
})

describe('the two MCP SDKs side by side', () => {
  // The first document locks pnpm itself; the project's own is the last.
  const lockfile = parseAllDocuments(read('pnpm-lock.yaml')).at(-1)?.toJS()
  const versionsOf = (name) =>
    Object.keys(lockfile.packages).flatMap((key) =>
      key.startsWith(`${name}@`) ? [key.slice(name.length + 1)] : []
    )

  it('pins each exactly', () => {
    const { devDependencies } = JSON.parse(read('package.json'))
    expect(devDependencies['@modelcontextprotocol/client']).toBe('2.6.0')
    expect(devDependencies['@modelcontextprotocol/sdk']).toBe('1.32.2')
    expect(versionsOf('@modelcontextprotocol/client')).toEqual(['2.6.0'])
    expect(versionsOf('@modelcontextprotocol/sdk')).toEqual(['1.32.2'])
  })

  it('resolves one zod for both', () => {
    expect(versionsOf('zod')).toHaveLength(1)
  })

  it('keeps the Claude Agent SDK on the v1 SDK', () => {
    const agentSdk = Object.keys(lockfile.snapshots).filter((key) =>
      key.startsWith('@anthropic-ai/claude-agent-sdk@')
    )
    expect(agentSdk).not.toEqual([])
    for (const key of agentSdk) {
      expect(key).toContain('@modelcontextprotocol/sdk@1.32.2')
      expect(key).not.toContain('@modelcontextprotocol/client')
    }
  })
})
