const people = '[data-sidebar-section-header="people"]'
const groups = '[data-sidebar-section-header="groups"]'
const add = '[data-chat-tab-strip-add], [data-contextual-tour-target="tab-create-menu"]'
const rail = (name: string): string => `[data-app-rail-item="${name}"]`

export const chatTips = [
  [
    'Ask Superagent',
    'Ask for a summary of your work and what needs your attention.',
    'What’s blocking the launch?',
    '[data-native-chat-composer-scope]'
  ],
  [
    'Switch models',
    'Choose a provider and model here, then select Apply. Available models depend on your account.',
    'Switch from Claude to Codex for a code review.',
    '[data-size="composer-model"], [data-agent-launch-picker-trigger]'
  ],
  [
    'Start a second chat',
    'Use + at the top to open a new chat without closing this one.',
    'Keep your launch plan open while drafting an announcement.',
    add
  ],
  [
    'People',
    'Sign in to add contacts by ID. Check your inbox for requests.',
    'Add Morgan Lee to your contacts.',
    people
  ],
  [
    'Edit your card',
    'Open your account menu and choose My Card to update what contacts see.',
    'Product designer · Working on mobile',
    rail('account')
  ],
  [
    'View a contact’s card',
    'Right-click a contact, choose Contact details, then open Profile card.',
    'See what Morgan is working on.',
    '[data-person-row]',
    people
  ],
  [
    'Start a group',
    'Use + beside Groups to bring people into one conversation.',
    'Create a group called Launch review.',
    groups
  ],
  [
    'Choose members',
    'Name the group, select the members, then choose Create when you’re ready.',
    'Invite Morgan and Riley to Launch review.',
    groups
  ],
  [
    'Chat',
    'Return to your conversations and pick up where you left off.',
    'Morgan shared a new mobile layout.',
    rail('workspaces')
  ],
  [
    'Activity',
    'Check requests and updates that need your attention.',
    'Jamie sent a contact request.',
    rail('activity')
  ],
  [
    'Tasks',
    'Follow work across your connected projects.',
    'Pull request #128 is waiting for review.',
    rail('tasks')
  ],
  [
    'Automations',
    'Schedule recurring work and check Runs for results.',
    'Get a morning brief at 9 AM every weekday.',
    rail('automations')
  ],
  [
    'Customize the sidebar',
    'Use the menu to choose which tabs stay visible.',
    'Pin Skills beside Tasks and Automations.',
    rail('more'),
    rail('customize')
  ]
] as const

export const moreTips = [
  [
    'Review ongoing work',
    'Open the Home panel to see current work and schedules.',
    'Tidy memory is running.',
    '[data-bot-home-panel]',
    '[data-bot-fold-key]'
  ],
  [
    'Connect an app',
    'Choose Add a connector in Home to link an app you use.',
    'Connect Linear to track issues.',
    '[data-bot-home-panel]',
    '[data-bot-fold-key]'
  ],
  [
    'Start a side chat',
    'Open a new chat for a separate discussion. Home Chat stays available.',
    'Brainstorm names in a separate chat.',
    add
  ],
  [
    'Browse files',
    'Open Files in the right sidebar to find notes and instructions.',
    'Look for meeting notes in the memory folder.',
    '[data-activity-item-id="explorer"]',
    '[data-right-sidebar-panel]'
  ]
] as const
