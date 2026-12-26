import { describe, expect, it } from 'vitest'
import { RPC_PARAMS_BY_METHOD } from '../rpc-contract/rpc-params-catalog.generated'
import { HUB_TOOL_CATALOG, hubGroupHasTools } from './hub-tool-catalog'
import { hubToolInputSchema } from './hub-tool-input-schema'
import { HUB_TOOL_GROUPS } from './hub-tool-groups'

const byName = (name: string) => {
  const tool = HUB_TOOL_CATALOG.find((entry) => entry.name === name)
  if (!tool) {
    throw new Error(`No tool ${name}`)
  }
  return tool
}

describe('hub tool catalog', () => {
  it('names every tool once, after its group', () => {
    const names = HUB_TOOL_CATALOG.map((tool) => tool.name)
    expect(new Set(names).size).toBe(names.length)
    for (const tool of HUB_TOOL_CATALOG) {
      expect(tool.name).toMatch(/^[a-z][a-z0-9_]*$/)
      expect(tool.name.startsWith(`${tool.group.replace('-', '_')}_`)).toBe(true)
    }
  })

  it('runs only methods this host has', () => {
    const missing = HUB_TOOL_CATALOG.filter((tool) => !(tool.method in RPC_PARAMS_BY_METHOD))
    expect(missing.map((tool) => tool.method)).toEqual([])
  })

  it.each(HUB_TOOL_CATALOG.map((tool) => [tool.name, tool] as const))(
    'describes the arguments of %s as an object without caller fields',
    (_name, tool) => {
      const schema = hubToolInputSchema(tool)
      expect(schema.type).toBe('object')
      const text = JSON.stringify(schema)
      expect(text).not.toMatch(/botToken|callerSessionId|expectedGhAccount|idempotencyKey/)
      for (const [field, value] of Object.entries(schema.properties ?? {})) {
        expect(Object.keys(value), `${tool.name}.${field}`).not.toEqual([])
      }
    }
  )

  it('says which arguments are needed and what type they take', () => {
    expect(hubToolInputSchema(byName('github_comment'))).toMatchObject({
      required: ['repo', 'number', 'body'],
      properties: {
        repo: { type: 'string' },
        number: { type: 'integer' },
        body: { type: 'string' }
      }
    })
    expect(hubToolInputSchema(byName('linear_search'))).toMatchObject({
      required: ['query'],
      properties: { query: { type: 'string' }, workspaceId: { type: 'string' } }
    })
    expect(hubToolInputSchema(byName('gmail_send')).required).toBeUndefined()
  })

  it('gives every write a line for the approval card', () => {
    for (const tool of HUB_TOOL_CATALOG.filter((entry) => entry.operation === 'write')) {
      expect(tool.summarize({}).length, tool.name).toBeGreaterThan(5)
    }
    expect(byName('gmail_send').summarize({ to: ['ada@example.com'], subject: 'Hello' })).toBe(
      'Send an email "Hello" to ada@example.com'
    )
  })

  it('always asks before merging, sharing or deleting, and before any Apple change', () => {
    expect(HUB_TOOL_CATALOG.filter((tool) => tool.alwaysAsk).map((tool) => tool.name)).toEqual([
      'google_calendar_delete',
      'google_drive_share',
      'github_merge_pr',
      'apple_calendar_create',
      'apple_calendar_update',
      'apple_reminders_create',
      'apple_reminders_update',
      'apple_reminders_complete',
      'knotport_network_publish',
      'knotport_network_unpublish',
      'knotport_network_share_link'
    ])
  })

  it('has tools for every group but Slack, which only a bot chat can use', () => {
    expect(HUB_TOOL_GROUPS.filter((group) => !hubGroupHasTools(group))).toEqual(['slack'])
  })
})
