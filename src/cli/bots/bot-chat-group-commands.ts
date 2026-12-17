export const groupCommands = {
  list: ['List local groups and placements', ''],
  create: ['Create a topic group', '--name <name>'],
  rename: ['Rename a group', '--group <id> --name <name>'],
  delete: ['Remove a group without deleting chats', '--group <id>'],
  reorder: ['Order all groups', '--ids <id,id,...>'],
  assign: ['Move a chat into a group', '--chat <id> --group <id>'],
  ungroup: ['Remove a chat from its group', '--chat <id>'],
  apply: ['Apply a JSON grouping plan atomically', '--plan <json>'],
  undo: ['Undo the last organization while keeping subsequent manual changes', '']
} as const
export const groupCommandNames = Object.keys(groupCommands)
