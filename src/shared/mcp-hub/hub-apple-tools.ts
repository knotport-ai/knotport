import { z } from 'zod'
import { AppleOperation, type AppleOperationInput } from '../bots/apple-events'
import { hubTools, type HubToolArgs, type HubToolSpec } from './hub-tool-spec'

export const APPLE_PERFORM_METHOD = 'bots.apple.perform'

type AppleAction = AppleOperationInput['action']

/** One Apple action's own fields. The host picks the action and the key that makes a write run once. */
function operationParams(action: AppleAction): z.ZodObject {
  const operation = AppleOperation.options.find(
    (option) => option.shape.action.safeParse(action).success
  )
  if (!operation) {
    throw new Error(`No Apple operation ${action}`)
  }
  const {
    action: _action,
    idempotencyKey: _key,
    scope: _scope,
    ...fields
  } = {
    idempotencyKey: undefined,
    scope: undefined,
    ...operation.shape
  }
  return z.strictObject(fields)
}

const shared = (action: AppleAction) => ({
  method: APPLE_PERFORM_METHOD,
  params: () => operationParams(action),
  fixed: { action }
})

/** An Apple change always waits for the owner, as it does for a bot. */
const write = (action: AppleAction) => ({ ...shared(action), alwaysAsk: true as const })

const said = (label: string) => (args: HubToolArgs) =>
  typeof args.title === 'string' ? `${label} "${args.title}"` : label

const calendar = hubTools('apple-calendar')
const reminders = hubTools('apple-reminders')
const contacts = hubTools('apple-contacts')

export const HUB_APPLE_TOOLS: readonly HubToolSpec[] = [
  calendar.read({
    ...shared('listCalendars'),
    name: 'apple_calendar_calendars',
    title: 'List Apple calendars',
    description: 'List the calendars on this Mac.'
  }),
  calendar.read({
    ...shared('listEvents'),
    name: 'apple_calendar_events',
    title: 'List Apple Calendar events',
    description: 'List events of one calendar over at most 31 days.'
  }),
  calendar.write({
    ...write('createEvent'),
    name: 'apple_calendar_create',
    title: 'Create an Apple Calendar event',
    description: 'Create an event on this Mac.',
    summarize: said('Create the Apple Calendar event')
  }),
  calendar.write({
    ...write('updateEvent'),
    name: 'apple_calendar_update',
    title: 'Change an Apple Calendar event',
    description: 'Change one occurrence of an event.',
    summarize: said('Change the Apple Calendar event')
  }),
  reminders.read({
    ...shared('listReminderLists'),
    name: 'apple_reminders_lists',
    title: 'List Apple Reminders lists',
    description: 'List the reminder lists on this Mac.'
  }),
  reminders.read({
    ...shared('listReminders'),
    name: 'apple_reminders_list',
    title: 'List Apple reminders',
    description: 'List the open or completed reminders of one list.'
  }),
  reminders.write({
    ...write('createReminder'),
    name: 'apple_reminders_create',
    title: 'Create an Apple reminder',
    description: 'Create a reminder on this Mac.',
    summarize: said('Create the reminder')
  }),
  reminders.write({
    ...write('updateReminder'),
    name: 'apple_reminders_update',
    title: 'Change an Apple reminder',
    description: 'Change a reminder.',
    summarize: said('Change the reminder')
  }),
  reminders.write({
    ...write('completeReminder'),
    name: 'apple_reminders_complete',
    title: 'Complete an Apple reminder',
    description: 'Mark a reminder done.',
    summarize: said('Complete an Apple reminder')
  }),
  contacts.read({
    ...shared('searchContacts'),
    name: 'apple_contacts_search',
    title: 'Search Apple Contacts',
    description: "Find people in this Mac's contacts by name, email or phone."
  })
]
