import type { CommandSpec } from '../discovery/command-spec'
import { LOCAL_COMMAND_FLAGS } from '../arguments/args'
import { NETWORK_ARTIFACT_COMMAND_SPECS } from './network-artifacts'
import { NETWORK_GRANT_COMMAND_SPECS } from './network-grants'

const DISCOVER_FLAGS = [
  ...LOCAL_COMMAND_FLAGS,
  'query',
  'kind',
  'type',
  'tag',
  'capability',
  'category',
  'scope',
  'online-only',
  'limit',
  'offset',
  'artifact-kind',
  'transport',
  'max-risk',
  'input-schema',
  'output-schema'
] as const

export const NETWORK_COMMAND_SPECS: CommandSpec[] = [
  ...NETWORK_ARTIFACT_COMMAND_SPECS,
  ...NETWORK_GRANT_COMMAND_SPECS,
  {
    path: ['network', 'publish'],
    summary:
      'Publish Content (page, docs, files) or a live Service (store, booking, saas_api, skill_mcp) to the Knotport Network',
    usage:
      'knotport network publish <path|https-url|-> --artifact [--dry-run] [--manifest <file>] [--new-version <resource-id>] [--version-label <label>] [--artifact-id <id>] [--title <title>] [--summary <text>] [--visibility <private|contacts|group|unlisted|public>] [--json]\nknotport network publish [--file <path> | --path <path> | --content <text> | --content-file <path>] [--title <title>] [--description <text>] [--summary <text>] [--slug <slug>] [--domain <hostname>] [--category <content|service>] [--type <page|docs|files|store|booking|saas_api|skill_mcp>] [--interfaces <skill,mcp,ucp,web>] [--visibility <public|friends|contacts|group|unlisted|lan|private>] [--tags <a,b>] [--settlement <policy>] [--threshold <amount>] [--currency <USD>] [--owner-kind <account|group>] [--group-slug <slug>] [--owner-handle <handle>] [--edge-cache] [--json]',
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
      'edge-cache',
      'artifact',
      'dry-run',
      'manifest',
      'new-version',
      'version-label',
      'artifact-id',
      'name'
    ],
    booleanFlags: ['edge-cache', 'artifact', 'dry-run'],
    positionalArgs: ['path'],
    examples: [
      'knotport network publish --title "kordi.ai Overview" --content "# kordi.ai\\n\\nOverview..." --category content --type docs',
      'knotport network publish --file ./SKILL.md --category service --type skill_mcp --interfaces skill,mcp --json',
      'knotport network publish --path ./ceramic-store.sqlite --title "Ceramic Store" --category service --type store --interfaces ucp,mcp,skill --visibility contacts',
      'knotport network publish ./index.html --category content --type page --visibility private --json',
      'knotport network publish ./pdf-tools --dry-run',
      'knotport network publish ./pdf-tools --artifact --json',
      'knotport network publish ./pdf-tools --new-version res_tools_01 --version-label 0.2.0',
      'cat openapi.yaml | knotport network publish - --artifact --name openapi.yaml --dry-run'
    ],
    notes: [
      'Visibility defaults to unlisted (only people with the link), or group for --owner-kind group. Public discoverability needs the owner to ask for --visibility public; an agent also needs the device setting that allows public artifact links.',
      '--content text is staged in the app data folder; nothing is written to the current directory.',
      '--artifact (implied by --dry-run, --manifest, --new-version, --version-label, - or an https:// address) reads a machine envelope from the bytes: kinds, operations, schemas, SHA-256 blobs and a risk tier. Title and summary are optional. A preflight for credentials, private paths and unsafe content runs first and stops the publish. Artifacts default to private.'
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
      'knotport network search [query] [--query <text>] [--type <kind>] [--kind <kind>] [--tag <tag>] [--capability <name>] [--category <cat>] [--scope <public|contacts|groups|all>] [--online-only] [--artifact-kind <kind>] [--transport <download|rest|mcp|stdio|a2a>] [--max-risk <R0|R1|R2|R3>] [--limit <n>] [--offset <n>] [--json]',
    allowedFlags: [...DISCOVER_FLAGS],
    booleanFlags: ['online-only'],
    positionalArgs: ['query'],
    examples: [
      'knotport network search "kordi.ai"',
      'knotport network search --type docs --scope all --limit 10 --json',
      'knotport network search --capability dev.ucp.shopping.checkout --online-only',
      'knotport network search --artifact-kind wasm --max-risk R2 --json'
    ]
  },
  {
    path: ['network', 'discover'],
    summary: 'Discover resources published on the Knotport Network',
    usage:
      'knotport network discover [query] [--query <text>] [--type <kind>] [--kind <kind>] [--tag <tag>] [--capability <name>] [--category <cat>] [--scope <public|contacts|groups|all>] [--online-only] [--artifact-kind <kind>] [--transport <download|rest|mcp|stdio|a2a>] [--max-risk <R0|R1|R2|R3>] [--limit <n>] [--offset <n>] [--json]',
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
    usage:
      'knotport network inspect <id-or-address> [--token <token>] [--manifest [--capability <name>]] [--json]',
    allowedFlags: [...LOCAL_COMMAND_FLAGS, 'target', 'id', 'token', 'manifest', 'capability'],
    booleanFlags: ['manifest'],
    positionalArgs: ['target'],
    examples: [
      'knotport network inspect res_store_01',
      'knotport network inspect knotport://shu/kordi-ai --json',
      'knotport network inspect knotport://shu/kordi-ai --manifest --json',
      'knotport network inspect https://shop.example.com --manifest --json'
    ],
    notes: [
      '--manifest reads the UCP profile and the capabilities usable from here; credentials go only to the Knotport API.',
      'An https:// address outside Knotport is read from its /.well-known/ucp and /.well-known/agent-card.json with no credential and no redirects; what it says is shown as untrusted data.'
    ]
  },
  {
    path: ['network', 'update'],
    summary:
      'Change the title, description, tags, visibility or settlement of a published resource',
    usage:
      'knotport network update <id> [--title <title>] [--description <text>] [--tags <a,b>] [--visibility <public|friends|contacts|group|unlisted|lan|private>] [--settlement <policy>] [--threshold <amount>] [--json]',
    allowedFlags: [
      ...LOCAL_COMMAND_FLAGS,
      'id',
      'title',
      'description',
      'summary',
      'tags',
      'visibility',
      'settlement',
      'threshold'
    ],
    positionalArgs: ['id'],
    examples: [
      'knotport network update res_store_01 --title "Ceramic Store" --visibility contacts',
      'knotport network update res_store_01 --visibility private --json'
    ]
  },
  {
    path: ['network', 'share-link', 'create'],
    summary: 'Create an unlisted share link for a resource you published; the link is shown once',
    usage:
      'knotport network share-link create <id> [--label <text>] [--can-negotiate] [--can-order] [--max-uses <n>] [--expires-days <n>] [--json]',
    allowedFlags: [
      ...LOCAL_COMMAND_FLAGS,
      'id',
      'label',
      'can-negotiate',
      'can-order',
      'max-uses',
      'expires-days'
    ],
    booleanFlags: ['can-negotiate', 'can-order'],
    positionalArgs: ['id'],
    examples: [
      'knotport network share-link create res_store_01 --label "Studio friends" --expires-days 7'
    ]
  },
  {
    path: ['network', 'share-link', 'list'],
    summary: 'List the share links of a resource you published',
    usage: 'knotport network share-link list <id> [--json]',
    allowedFlags: [...LOCAL_COMMAND_FLAGS, 'id'],
    positionalArgs: ['id'],
    examples: ['knotport network share-link list res_store_01 --json']
  },
  {
    path: ['network', 'share-link', 'revoke'],
    destructive: true,
    summary: 'Revoke a share link so it no longer opens the resource',
    usage: 'knotport network share-link revoke <id> <token-id> [--json]',
    allowedFlags: [...LOCAL_COMMAND_FLAGS, 'id', 'token-id'],
    positionalArgs: ['id', 'token-id'],
    examples: ['knotport network share-link revoke res_store_01 tok_01']
  },
  {
    path: ['network', 'negotiate', 'start'],
    summary:
      'Open a negotiation with a Knotport Network resource as a buyer; the owner approves any order',
    usage:
      'knotport network negotiate start <id-or-address> --intent <text> --items <variant[:qty[:price]],...> [--currency <USD>] [--token <token>] [--json]',
    allowedFlags: [...LOCAL_COMMAND_FLAGS, 'resource', 'intent', 'items', 'currency', 'token'],
    positionalArgs: ['resource'],
    examples: [
      'knotport network negotiate start knotport://shu/ceramic-store --intent "Two blue mugs" --items mug-blue:2:18.00'
    ]
  },
  {
    path: ['network', 'negotiate', 'status'],
    summary: 'Show the state, round and version of a negotiation',
    usage: 'knotport network negotiate status <id-or-address> --negotiation <id> [--json]',
    allowedFlags: [...LOCAL_COMMAND_FLAGS, 'resource', 'negotiation'],
    positionalArgs: ['resource'],
    examples: ['knotport network negotiate status res_store_01 --negotiation neg_01 --json']
  },
  {
    path: ['network', 'negotiate', 'counter'],
    summary: 'Send a new offer in a negotiation',
    usage:
      'knotport network negotiate counter <id-or-address> --negotiation <id> --items <variant[:qty[:price]],...> [--message <text>] [--expected-version <n>] [--currency <USD>] [--json]',
    allowedFlags: [
      ...LOCAL_COMMAND_FLAGS,
      'resource',
      'negotiation',
      'items',
      'message',
      'expected-version',
      'currency'
    ],
    positionalArgs: ['resource'],
    examples: [
      'knotport network negotiate counter res_store_01 --negotiation neg_01 --items mug-blue:2:16.00 --expected-version 2'
    ]
  },
  {
    path: ['network', 'negotiate', 'accept'],
    summary: "Accept the seller's latest terms; the seller's owner still approves the order",
    usage:
      'knotport network negotiate accept <id-or-address> --negotiation <id> [--message <text>] [--expected-version <n>] [--json]',
    allowedFlags: [
      ...LOCAL_COMMAND_FLAGS,
      'resource',
      'negotiation',
      'message',
      'expected-version'
    ],
    positionalArgs: ['resource'],
    examples: ['knotport network negotiate accept res_store_01 --negotiation neg_01']
  },
  {
    path: ['network', 'negotiate', 'withdraw'],
    destructive: true,
    summary: 'Withdraw from a negotiation',
    usage:
      'knotport network negotiate withdraw <id-or-address> --negotiation <id> [--message <text>] [--expected-version <n>] [--json]',
    allowedFlags: [
      ...LOCAL_COMMAND_FLAGS,
      'resource',
      'negotiation',
      'message',
      'expected-version'
    ],
    positionalArgs: ['resource'],
    examples: ['knotport network negotiate withdraw res_store_01 --negotiation neg_01']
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
