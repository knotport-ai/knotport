import { ABUSE_REPORT_REASONS, RESOURCE_KINDS, VISIBILITY_TIERS } from '../types.js'

export const MCP_TOOLS = [
  {
    name: 'network_search',
    description: 'Search public (or authenticated) resources across the Knotport Network.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Search keywords.' },
        type: {
          type: 'string',
          enum: [...RESOURCE_KINDS],
          description: 'Optional resource kind filter.'
        },
        capability: { type: 'string', description: 'Optional UCP capability filter.' },
        tag: { type: 'string', description: 'Optional tag filter.' },
        online_only: { type: 'boolean', description: 'Only return online hosts.' },
        limit: { type: 'integer', minimum: 1, maximum: 100 }
      }
    }
  },
  {
    name: 'network_inspect',
    description:
      'Resolve a knotport:// URI or fetch an external https://.../.well-known/ucp manifest.',
    inputSchema: {
      type: 'object',
      required: ['address'],
      properties: {
        address: {
          type: 'string',
          description: 'knotport://handle/slug, @handle/slug, or https://host/.well-known/ucp'
        },
        token: {
          type: 'string',
          description: 'Optional unlisted kp_res_... capability token.'
        }
      }
    }
  },
  {
    name: 'network_publish',
    description:
      'Publish a resource to the Knotport Network after running client-side secret/path preflight checks. Requires user confirmation before calling.',
    inputSchema: {
      type: 'object',
      required: ['title'],
      properties: {
        title: { type: 'string' },
        slug: { type: 'string' },
        type: { type: 'string', enum: [...RESOURCE_KINDS] },
        visibility: { type: 'string', enum: [...VISIBILITY_TIERS] },
        summary: { type: 'string' },
        tags: { type: 'array', items: { type: 'string' } },
        file_path: {
          type: 'string',
          description: 'Optional local file or directory path for static snapshot upload.'
        },
        snapshot_content: {
          type: 'string',
          description: 'Optional inline static snapshot content (scanned before upload).'
        },
        snapshot_content_type: {
          type: 'string',
          enum: ['text/html', 'text/markdown', 'text/plain', 'application/json', 'text/css']
        },
        confirm_attestation: {
          type: 'boolean',
          description: 'Set true only after the user explicitly accepts Publisher Terms.'
        }
      }
    }
  },
  {
    name: 'network_unpublish',
    description:
      'Immediately unpublish a resource owned by the authenticated account and purge its hosted snapshot.',
    inputSchema: {
      type: 'object',
      required: ['resource_id'],
      properties: {
        resource_id: { type: 'string', description: 'Resource UUID to unpublish.' }
      }
    }
  },
  {
    name: 'network_report',
    description: 'Submit an abuse or takedown report against a Knotport Network resource.',
    inputSchema: {
      type: 'object',
      required: ['resource_id', 'reason'],
      properties: {
        resource_id: { type: 'string', description: 'Target resource UUID.' },
        reason: { type: 'string', enum: [...ABUSE_REPORT_REASONS] },
        details: { type: 'string', description: 'Optional explanation (max 2000 chars).' }
      }
    }
  }
] as const
