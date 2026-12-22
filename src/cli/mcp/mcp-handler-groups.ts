import type { HandlerGroup } from '../dispatch/handler-group-manifest'

export const MCP_HANDLER_GROUPS: readonly HandlerGroup[] = [
  {
    name: 'mcp-list',
    keys: ['mcp list'],
    load: async () => (await import('./mcp-list.js')).MCP_LIST_HANDLERS
  },
  {
    name: 'mcp',
    keys: ['mcp connect'],
    load: async () => (await import('./mcp-connect.js')).MCP_HANDLERS
  },
  {
    name: 'mcp-exec',
    keys: ['mcp exec', 'mcp env'],
    load: async () => (await import('./mcp-exec.js')).MCP_EXEC_HANDLERS
  },
  {
    name: 'mcp-attach',
    keys: ['mcp attach', 'mcp detach'],
    load: async () => (await import('./mcp-attach.js')).MCP_ATTACH_HANDLERS
  },
  {
    name: 'mcp-clients',
    keys: ['mcp clients', 'mcp grant', 'mcp manage', 'mcp yield'],
    load: async () => (await import('./mcp-clients.js')).MCP_CLIENTS_HANDLERS
  },
  {
    name: 'mcp-doctor',
    keys: ['mcp doctor'],
    load: async () => (await import('./mcp-doctor.js')).MCP_DOCTOR_HANDLERS
  },
  {
    name: 'mcp-serve',
    keys: ['mcp serve'],
    load: async () => (await import('./mcp-serve.js')).MCP_SERVE_HANDLERS
  }
]
