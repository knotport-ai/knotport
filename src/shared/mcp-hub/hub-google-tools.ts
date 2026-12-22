import * as files from '../rpc-contract/google-files-params'
import * as reads from '../rpc-contract/google-read-params'
import * as writes from '../rpc-contract/google-write-params'
import { hubTools, type HubToolSpec } from './hub-tool-spec'

/** A Google call's caller fields come from the host, never from a client. */
const CALLER = { botToken: true, callerSessionId: true } as const

const ACCOUNT = { accountArg: 'account' }
const gmail = hubTools('gmail', ACCOUNT)
const calendar = hubTools('google_calendar', ACCOUNT)
const drive = hubTools('google_drive', ACCOUNT)

const GMAIL_TOOLS: readonly HubToolSpec[] = [
  gmail.read({
    name: 'gmail_search',
    method: 'google.gmail.search',
    params: () => reads.GmailSearchParams.omit(CALLER),
    title: 'Search Gmail',
    description:
      "Search the owner's mail with Gmail search syntax, for example from:sam newer_than:7d."
  }),
  gmail.read({
    name: 'gmail_read',
    method: 'google.gmail.read',
    params: () => reads.GmailReadParams.omit(CALLER),
    title: 'Read a Gmail message or thread',
    description: 'Read a message or thread by the ref gmail_search returned, or by its Gmail link.'
  }),
  gmail.read({
    name: 'gmail_attachment',
    method: 'google.gmail.attachment',
    params: () => reads.GmailAttachmentParams.omit(CALLER),
    title: 'Get a Gmail attachment',
    description: 'Get one attachment by the ref gmail_read returned.'
  }),
  gmail.write({
    name: 'gmail_draft',
    method: 'google.gmail.draft',
    params: () => writes.GmailDraftParams.omit(CALLER),
    title: 'Save a Gmail draft',
    description: 'Save a new, reply or forward draft without sending it.'
  }),
  gmail.write({
    name: 'gmail_send',
    method: 'google.gmail.sendMessage',
    params: () => writes.GmailSendMessageParams.omit(CALLER),
    title: 'Send an email',
    description: 'Send an email, a reply (replyTo) or a forward (forward) as the owner.'
  }),
  gmail.write({
    name: 'gmail_modify',
    method: 'google.gmail.modify',
    params: () => writes.GmailModifyParams.omit(CALLER),
    title: 'Change Gmail labels',
    description: 'Add or remove labels on messages, for example archive by removing INBOX.'
  })
]

const CALENDAR_TOOLS: readonly HubToolSpec[] = [
  calendar.read({
    name: 'google_calendar_list',
    method: 'google.calendar.list',
    params: () => reads.CalendarListParams.omit(CALLER),
    title: 'List calendar events',
    description: "List events on the owner's Google Calendar between two times."
  }),
  calendar.read({
    name: 'google_calendar_calendars',
    method: 'google.calendar.calendars',
    params: () => reads.CalendarCalendarsParams.omit(CALLER),
    title: 'List calendars',
    description: 'List the Google calendars the owner can see.'
  }),
  calendar.read({
    name: 'google_calendar_get',
    method: 'google.calendar.get',
    params: () => reads.CalendarGetParams.omit(CALLER),
    title: 'Read a calendar event',
    description: 'Read one event by its ref or link.'
  }),
  calendar.read({
    name: 'google_calendar_suggest_time',
    method: 'google.calendar.suggestTime',
    params: () => writes.CalendarSuggestTimeParams.omit(CALLER),
    title: 'Suggest a meeting time',
    description: 'Find times when the owner and the people named are free.'
  }),
  calendar.write({
    name: 'google_calendar_create',
    method: 'google.calendar.create',
    params: () => writes.CalendarCreateParams.omit(CALLER),
    title: 'Create a calendar event',
    description: 'Create an event. Guests are emailed unless notify is false.'
  }),
  calendar.write({
    name: 'google_calendar_update',
    method: 'google.calendar.update',
    params: () => writes.CalendarUpdateParams.omit(CALLER),
    title: 'Change a calendar event',
    description: 'Change an event by its ref; fields left out stay as they are.'
  }),
  calendar.write({
    name: 'google_calendar_delete',
    method: 'google.calendar.delete',
    params: () => writes.CalendarDeleteParams.omit(CALLER),
    title: 'Delete a calendar event',
    description: 'Delete an event by its ref.',
    alwaysAsk: true
  }),
  calendar.write({
    name: 'google_calendar_respond',
    method: 'google.calendar.respond',
    params: () => writes.CalendarRespondParams.omit(CALLER),
    title: 'Answer a calendar invitation',
    description: 'Accept, decline or answer maybe to an invitation.'
  })
]

const DRIVE_TOOLS: readonly HubToolSpec[] = [
  drive.read({
    name: 'google_drive_search',
    method: 'google.drive.search',
    params: () => files.DriveSearchParams.omit(CALLER),
    title: 'Search Google Drive',
    description: "Search the owner's Drive by name and content."
  }),
  drive.read({
    name: 'google_drive_list',
    method: 'google.drive.list',
    params: () => files.DriveListParams.omit(CALLER),
    title: 'List a Drive folder',
    description: 'List what a Drive folder holds.'
  }),
  drive.read({
    name: 'google_drive_read',
    method: 'google.drive.read',
    params: () => files.DriveReadParams.omit(CALLER),
    title: 'Read a Drive file',
    description: 'Read a Drive file as text.'
  }),
  drive.read({
    name: 'google_drive_download',
    method: 'google.drive.download',
    params: () => files.DriveDownloadParams.omit(CALLER),
    title: 'Download a Drive file',
    description: "Get a Drive file's bytes as base64. A large file is cut; read it as text instead."
  }),
  drive.read({
    name: 'google_drive_read_doc',
    method: 'google.docs.read',
    params: () => files.DocsReadParams.omit(CALLER),
    title: 'Read a Google Doc',
    description: 'Read a Google Doc as Markdown.'
  }),
  drive.read({
    name: 'google_drive_read_sheet',
    method: 'google.sheets.read',
    params: () => files.SheetsReadParams.omit(CALLER),
    title: 'Read a Google Sheet',
    description: 'Read cells of a Google Sheet.'
  }),
  drive.write({
    name: 'google_drive_upload',
    method: 'google.drive.upload',
    params: () => files.DriveUploadParams.omit(CALLER),
    title: 'Upload to Google Drive',
    description: 'Upload a file, given as base64.'
  }),
  drive.write({
    name: 'google_drive_mkdir',
    method: 'google.drive.mkdir',
    params: () => files.DriveMkdirParams.omit(CALLER),
    title: 'Make a Drive folder',
    description: 'Make a folder in Google Drive.'
  }),
  drive.write({
    name: 'google_drive_move',
    method: 'google.drive.move',
    params: () => files.DriveMoveParams.omit(CALLER),
    title: 'Move a Drive file',
    description: 'Move a file into another Drive folder.'
  }),
  drive.write({
    name: 'google_drive_share',
    method: 'google.drive.share',
    params: () => files.DriveShareParams.omit(CALLER),
    title: 'Share a Drive file',
    description: 'Give people access to a Drive file.',
    alwaysAsk: true
  }),
  drive.write({
    name: 'google_drive_create_doc',
    method: 'google.docs.create',
    params: () => files.DocsCreateParams.omit(CALLER),
    title: 'Create a Google Doc',
    description: 'Create a Google Doc from Markdown.'
  }),
  drive.write({
    name: 'google_drive_append_doc',
    method: 'google.docs.append',
    params: () => files.DocsAppendParams.omit(CALLER),
    title: 'Add to a Google Doc',
    description: 'Add Markdown to the end of a Google Doc.'
  }),
  drive.write({
    name: 'google_drive_replace_doc',
    method: 'google.docs.replace',
    params: () => files.DocsReplaceParams.omit(CALLER),
    title: 'Replace text in a Google Doc',
    description: 'Replace passages of a Google Doc.'
  }),
  drive.write({
    name: 'google_drive_comment_doc',
    method: 'google.docs.comment',
    params: () => files.DocsCommentParams.omit(CALLER),
    title: 'Comment on a Google Doc',
    description: 'Comment on a Google Doc, on a passage when one is given.'
  }),
  drive.write({
    name: 'google_drive_create_sheet',
    method: 'google.sheets.create',
    params: () => files.SheetsCreateParams.omit(CALLER),
    title: 'Create a Google Sheet',
    description: 'Create an empty Google Sheet.'
  }),
  drive.write({
    name: 'google_drive_write_sheet',
    method: 'google.sheets.write',
    params: () => files.SheetsWriteParams.omit(CALLER),
    title: 'Write Google Sheet cells',
    description: 'Write rows into a range of a Google Sheet.'
  }),
  drive.write({
    name: 'google_drive_append_sheet',
    method: 'google.sheets.append',
    params: () => files.SheetsAppendParams.omit(CALLER),
    title: 'Add Google Sheet rows',
    description: 'Add rows after the last one of a Google Sheet.'
  }),
  drive.write({
    name: 'google_drive_upsert_sheet',
    method: 'google.sheets.upsert',
    params: () => files.SheetsUpsertParams.omit(CALLER),
    title: 'Add or update Google Sheet rows',
    description: 'Update the rows whose key column matches, and add the rest.'
  })
]

export const HUB_GOOGLE_TOOLS: readonly HubToolSpec[] = [
  ...GMAIL_TOOLS,
  ...CALENDAR_TOOLS,
  ...DRIVE_TOOLS
]
