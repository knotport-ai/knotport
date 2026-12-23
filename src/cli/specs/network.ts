import type { CommandSpec } from '../discovery/command-spec'
import { LOCAL_COMMAND_FLAGS } from '../arguments/args'

const DISCOVER_FLAGS = [
  ...LOCAL_COMMAND_FLAGS,
  'query',
  'kind',
  'type',
  'tag',
  'category',
  'scope',
  'online-only',
  'limit',
  'offset'
] as const

export const NETWORK_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['network', 'publish'],
    summary:
      'Publish Content (page, docs, files) or a live Service (store, booking, saas_api, skill_mcp) to the Knotport Network',
    usage:
      'knotport network publish [--file <path> | --path <path> | --content <text> | --content-file <path>] [--title <title>] [--description <text>] [--summary <text>] [--slug <slug>] [--domain <hostname>] [--category <content|service>] [--type <page|docs|files|store|booking|saas_api|skill_mcp>] [--interfaces <skill,mcp,ucp,web>] [--visibility <public|friends|contacts|group|unlisted|lan|private>] [--tags <a,b>] [--settlement <policy>] [--threshold <amount>] [--currency <USD>] [--owner-kind <account|group>] [--group-slug <slug>] [--owner-handle <handle>] [--edge-cache] [--json]',
    allowedFlags: [
      ...LOCAL_COMMAND_FLAGS,
      'path',
      'file',
      'content',
      'content-file',
      'title',
      'description',
      'summary',
      'slug',
      'domain',
      'visibility',
      'kind',
      'type',
      'interfaces',
      'tags',
      'category',
      'settlement',
      'threshold',
      'currency',
      'owner-kind',
      'group-slug',
      'owner-handle',
      'edge-cache'
    ],
    booleanFlags: ['edge-cache'],
    positionalArgs: ['path'],
    examples: [
      'knotport network publish --title "kordi.ai Overview" --content "# kordi.ai\\n\\nOverview..." --category content --type docs --visibility public',
      'knotport network publish --file ./SKILL.md --category service --type skill_mcp --interfaces skill,mcp --visibility public --json',
      'knotport network publish --path ./ceramic-store.sqlite --title "Ceramic Store" --category service --type store --interfaces ucp,mcp,skill --visibility public_discoverable',
      'knotport network publish ./index.html --category content --type page --visibility unlisted_link --json'
    ]
  },
  {
    path: ['network', 'space-publish'],
    summary:
      'Ask the bot owner to post one output file into the shared files of this group or 1:1 chat; nothing is shared until they approve',
    usage:
      'knotport network space-publish <path> [--space <conversationId>] [--name <file name>] [--note <text>] [--json]',
    allowedFlags: [...LOCAL_COMMAND_FLAGS, 'path', 'file', 'space', 'name', 'note'],
    positionalArgs: ['path'],
    examples: [
      'knotport network space-publish ./reports/smoke-report.md --note "Desktop smoke checks"',
      'knotport network space-publish /tmp/build/summary.pdf --space 6f1c2d3e-0000-4000-8000-000000000001 --json'
    ]
  },
  {
    path: ['network', 'list'],
    summary: 'List your resources published to the Knotport Network',
    usage: 'knotport network list [--json]',
    allowedFlags: [...LOCAL_COMMAND_FLAGS]
  },
  {
    path: ['network', 'search'],
    summary: 'Search and discover resources on the Knotport Network',
    usage:
      'knotport network search [query] [--query <text>] [--type <kind>] [--kind <kind>] [--tag <tag>] [--category <cat>] [--scope <public|contacts|groups|all>] [--online-only] [--limit <n>] [--offset <n>] [--json]',
    allowedFlags: [...DISCOVER_FLAGS],
    booleanFlags: ['online-only'],
    positionalArgs: ['query'],
    examples: [
      'knotport network search "kordi.ai"',
      'knotport network search --type docs --scope all --limit 10 --json'
    ]
  },
  {
    path: ['network', 'discover'],
    summary: 'Discover resources published on the Knotport Network',
    usage:
      'knotport network discover [query] [--query <text>] [--type <kind>] [--kind <kind>] [--tag <tag>] [--category <cat>] [--scope <public|contacts|groups|all>] [--online-only] [--limit <n>] [--offset <n>] [--json]',
    allowedFlags: [...DISCOVER_FLAGS],
    booleanFlags: ['online-only'],
    positionalArgs: ['query'],
    examples: [
      'knotport network discover',
      'knotport network discover "ceramic store" --scope public --json'
    ]
  },
  {
    path: ['network', 'inspect'],
    summary: 'Inspect a Knotport Network resource by resource ID or knotport:// / HTTPS address',
    usage: 'knotport network inspect <id-or-address> [--token <token>] [--json]',
    allowedFlags: [...LOCAL_COMMAND_FLAGS, 'target', 'id', 'token'],
    positionalArgs: ['target'],
    examples: [
      'knotport network inspect res_store_01',
      'knotport network inspect knotport://shu/kordi-ai --json'
    ]
  },
  {
    path: ['network', 'verify-domain'],
    summary: 'Verify DNS records for a custom domain attached to a published resource',
    usage: 'knotport network verify-domain <id> [--json]',
    allowedFlags: [...LOCAL_COMMAND_FLAGS, 'id'],
    positionalArgs: ['id'],
    examples: ['knotport network verify-domain res_store_01 --json']
  },
  {
    path: ['network', 'unpublish'],
    destructive: true,
    summary: 'Archive and unpublish a resource from the Knotport Network',
    usage: 'knotport network unpublish <id> [--json]',
    allowedFlags: [...LOCAL_COMMAND_FLAGS, 'id'],
    positionalArgs: ['id'],
    examples: ['knotport network unpublish res_store_01']
  }
]
