import type { ActivityBarItem } from './activity-bar-buttons'

type RightSidebarActivityVisibilityState = {
  isFolder: boolean
  isFolderWorkspace: boolean
  /** The workspace runs on an SSH host (directly or through its managed server) or a paired server. */
  hasRemoteHost: boolean
  /** The workspace is a bot's home, whose page keeps only its own panels. */
  isBot: boolean
  /** The workspace is a bot group's home: members' workers attach to each bot's own home, so its folder panels are always empty. */
  isGroupHome?: boolean
  /** People 1:1 DM or unified Group chat: shows strictly Home, Files and Bots. */
  isConversationChat?: boolean
  /** The focused native chat has started orchestration workers, which the Activity panel lists. */
  hasChatWorkers?: boolean
}

export function getVisibleRightSidebarActivityItems(
  items: ActivityBarItem[],
  {
    isFolder,
    isFolderWorkspace,
    hasRemoteHost,
    isBot,
    isGroupHome = false,
    isConversationChat = false,
    hasChatWorkers = false
  }: RightSidebarActivityVisibilityState
): ActivityBarItem[] {
  if (isConversationChat) {
    // People 1:1 DMs and unified Groups show strictly Home (tasks/items), Files (scoped folder) and
    // Bots (who can mention the owner's bots here, and on which model).
    const home = items.find((item) => item.id === 'bot-activity')
    const files = items.find((item) => item.id === 'explorer')
    const bots = items.find((item) => item.id === 'conversation-bots')
    return [home, files, bots].filter((item): item is ActivityBarItem => item !== undefined)
  }
  if (isGroupHome) {
    // A group's page keeps its Items; its folder panels are always empty.
    return items.filter((item) => item.botOnly)
  }
  if (isBot) {
    // A bot's own tabs lead; Files comes last.
    return [
      ...items.filter((item) => item.botOnly || item.botPageOnly),
      ...items.filter((item) => item.onBotPage)
    ]
  }
  return items.filter(
    (item) =>
      !item.botPageOnly &&
      (item.botOnly
        ? hasChatWorkers
        : (!item.gitOnly ||
            !isFolder ||
            (isFolderWorkspace && !isGroupHome && item.id === 'source-control')) &&
          (!item.folderOnly || (isFolderWorkspace && !isGroupHome)) &&
          (!item.remoteHostOnly || hasRemoteHost))
  )
}
