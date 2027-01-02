import { groupCommandNames } from './bot-chat-group-commands'
import type { HandlerGroup } from '../dispatch/handler-group-manifest'

export const BOT_HANDLER_GROUPS: HandlerGroup[] = [
  {
    name: 'bot-chat-groups',
    keys: groupCommandNames.map((name) => `bot chats group ${name}`),
    load: async () => (await import('./bot-chat-groups.js')).BOT_CHAT_GROUP_HANDLERS
  },
  {
    name: 'bot',
    keys: ['bot list', 'bot chats', 'bot chats open', 'bot new-chat'],
    load: async () => (await import('./bot.js')).BOT_HANDLERS
  },
  {
    name: 'bot-memory',
    keys: [
      'bot memory add',
      'bot memory supersede',
      'bot memory edit',
      'bot memory forget',
      'bot memory search',
      'bot memory show',
      'bot memory log',
      'bot memory revert',
      'bot memory consolidate'
    ],
    load: async () => (await import('./bot-memory.js')).BOT_MEMORY_HANDLERS
  },
  {
    name: 'bot-create',
    keys: ['bot create'],
    load: async () => (await import('./bot-create.js')).BOT_CREATE_HANDLERS
  },
  {
    name: 'bot-look-around',
    keys: ['bot suggest', 'bot look-around set'],
    load: async () => (await import('./bot-look-around.js')).BOT_LOOK_AROUND_HANDLERS
  },
  {
    name: 'bot-goals',
    keys: [
      'bot goal create',
      'bot goal suggest',
      'bot goal list',
      'bot goal show',
      'bot goal set',
      'bot goal archive',
      'bot finding record',
      'bot finding link',
      'bot finding list',
      'bot proposal draft',
      'bot proposal withdraw'
    ],
    load: async () => (await import('./bot-goals.js')).BOT_GOAL_HANDLERS
  },
  {
    name: 'bot-fallbacks',
    keys: ['bot fallbacks', 'bot fallbacks set'],
    load: async () => (await import('./bot-fallbacks.js')).BOT_FALLBACK_HANDLERS
  },
  {
    name: 'bot-set',
    keys: ['bot set'],
    load: async () => (await import('./bot-set.js')).BOT_SET_HANDLERS
  },
  {
    name: 'bot-work',
    keys: ['bot work list', 'bot work forget', 'bot report-told'],
    load: async () => (await import('./bot-work.js')).BOT_WORK_HANDLERS
  },
  {
    name: 'bot-items',
    keys: [
      'bot item add',
      'bot item set',
      'bot item deliver',
      'bot item comment',
      'bot item done',
      'bot item cancel',
      'bot item link',
      'bot item reassign',
      'bot item list',
      'bot item show'
    ],
    load: async () => (await import('./bot-items.js')).BOT_ITEM_HANDLERS
  },
  {
    name: 'bot-import',
    keys: ['bot import sources', 'bot import read', 'bot import plan', 'bot import done'],
    load: async () => (await import('./bot-import.js')).BOT_IMPORT_HANDLERS
  },
  {
    name: 'bot-tools',
    keys: ['bot tools', 'bot tools add', 'bot tools rm', 'bot tools connect'],
    load: async () => (await import('./bot-tools.js')).BOT_TOOLS_HANDLERS
  },
  {
    name: 'webhooks',
    keys: ['webhooks list', 'webhooks show', 'webhooks calls', 'webhooks check'],
    load: async () => (await import('../webhooks/webhooks.js')).WEBHOOK_HANDLERS
  },
  {
    name: 'bot-reply',
    keys: ['bot reply'],
    load: async () => (await import('./bot-reply.js')).BOT_REPLY_HANDLERS
  },
  {
    name: 'bot-delegate',
    keys: ['bot delegate'],
    load: async () => (await import('./bot-delegate.js')).BOT_DELEGATE_HANDLERS
  },
  {
    name: 'bot-delegations',
    keys: ['bot delegations'],
    load: async () => (await import('./bot-delegations.js')).BOT_DELEGATIONS_HANDLERS
  },
  {
    name: 'bot-discuss',
    keys: ['bot discuss'],
    load: async () => (await import('./bot-discuss.js')).BOT_DISCUSS_HANDLERS
  },
  {
    name: 'bot-connectors',
    keys: ['bot connectors'],
    load: async () => (await import('./bot-connectors.js')).BOT_CONNECTORS_HANDLERS
  },
  {
    name: 'bot-google-setup',
    keys: [
      'bot google-setup show',
      'bot google-setup start',
      'bot google-setup step',
      'bot google-setup need-user',
      'bot google-setup set',
      'bot google-setup answer',
      'bot google-setup done',
      'bot google-setup fail'
    ],
    load: async () => (await import('./bot-google-setup.js')).BOT_GOOGLE_SETUP_HANDLERS
  },
  {
    name: 'bot-composio',
    keys: ['bot composio setup', 'bot composio events'],
    load: async () => (await import('./bot-composio.js')).BOT_COMPOSIO_HANDLERS
  },
  {
    name: 'google',
    keys: [
      'google status',
      'google client import',
      'google client export',
      'google connect',
      'google disconnect',
      'google bot'
    ],
    load: async () => (await import('../google/google.js')).GOOGLE_HANDLERS
  },
  {
    name: 'google-default',
    keys: ['google default'],
    load: async () => (await import('../google/google-default-account.js')).GOOGLE_DEFAULT_HANDLERS
  },
  {
    name: 'google-read',
    keys: ['gmail search', 'gmail read', 'calendar list', 'calendar get', 'contacts find'],
    load: async () => (await import('../google/google-read.js')).GOOGLE_READ_HANDLERS
  },
  {
    name: 'google-files',
    keys: [
      'drive search',
      'drive list',
      'drive read',
      'drive upload',
      'drive mkdir',
      'drive move',
      'drive share',
      'docs read',
      'docs create',
      'docs append',
      'docs replace',
      'docs comment',
      'sheets create',
      'sheets read',
      'sheets write',
      'sheets append',
      'sheets upsert'
    ],
    load: async () => (await import('../google/google-files.js')).GOOGLE_FILES_HANDLERS
  },
  {
    name: 'google-write',
    keys: [
      'gmail draft',
      'gmail send',
      'gmail archive',
      'gmail label',
      'gmail mark-read',
      'calendar create',
      'calendar update',
      'calendar delete',
      'calendar respond',
      'calendar suggest-time'
    ],
    load: async () => (await import('../google/google-write.js')).GOOGLE_WRITE_HANDLERS
  },
  {
    name: 'slack',
    keys: [
      'slack find',
      'slack check',
      'slack read',
      'slack post',
      'slack react',
      'slack edit',
      'slack delete',
      'slack pin',
      'slack canvas',
      'slack list',
      'slack scheduled',
      'slack attach'
    ],
    load: async () => (await import('../slack/slack.js')).SLACK_HANDLERS
  }
]
