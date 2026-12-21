import { OFFER_SOURCES } from '../../shared/bots/bot-connector-offer'
import type { CommandSpec } from '../discovery/command-spec'
import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'

export const BOT_CONNECTORS_SPEC: CommandSpec = {
  path: ['bot', 'connectors'],
  summary:
    'Show, per service, which tool to use, who it acts as, whether it is signed in, and where this bot is',
  usage: `knotport bot connectors [--offer <${OFFER_SOURCES.join('|')}> [--workspace <name>] [--server-id <id>] [--continuation-label <label> --continuation-prompt <text> [--required-connectors <list>]] | --apple <operation> [--input <json>]] [--json]`,
  allowedFlags: [
    ...GLOBAL_FLAGS,
    'offer',
    'apple',
    'input',
    'workspace',
    'server-id',
    'continuation-label',
    'continuation-prompt',
    'required-connectors'
  ],
  notes: [
    "Run it from a bot's chat. GitHub and Linear act as the bot's owner (gh, knotport linear); Slack is the bot itself (knotport slack). A service that isn't signed in prints the one line to tell its owner.",
    "Lists each workspace the bot is in (and each Linear workspace's teams) as refs for automations.",
    'In a private owner chat, --apple listCalendars or listReminderLists discovers IDs. Use --input with a JSON object. listEvents needs calendarId, start, end (ISO with offset, at most 31 days), timeZone (IANA). listReminders needs calendarId and completed (boolean). Both accept limit from 1 to 100.',
    'For Selected Folders, listFolders discovers available folder IDs. listFolderEntries takes folderId, optional relative path, depth (1–4), and limit (1–100). readFolderMetadata and readFolderText take folderId and a relative path. Text reads are bounded to 64 KiB of UTF-8.',
    'For Apple Contacts, searchContacts takes by (name, email, or phone), query, and optional limit (1–25). Email and phone searches require the full address or number.',
    'All changes require owner review, calendarId, timeZone, scope "this" and a unique idempotencyKey. createEvent takes title, start and end. updateEvent also needs id and occurrenceStart from the original event. createReminder takes title and optional due (ISO with offset). updateReminder also needs id. completeReminder needs id. Only timed events without attendees and nonrecurring reminders can be edited.',
    'Use --offer mcp with --server-id for a managed server. To offer a one-tap follow-up, supply its label and exact prompt. --required-connectors defaults to the offered service or takes a comma-separated list including it, e.g. slack,linear.',
    '--offer shows the owner a Connect card when setup is available. When the turn answers a Slack, Linear or GitHub thread, the answer says what to tell the owner there. --workspace names a workspace they asked for that is not listed. Signed out of Knotport, a connector the bot has or webhook shows a Sign in line.'
  ]
}
