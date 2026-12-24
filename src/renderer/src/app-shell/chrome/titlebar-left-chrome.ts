export type LeftTitlebarChromeLayoutInput = {
  workspaceChromeActive: boolean
  /** A page beside the list with a title bar of its own: People and Group chats, and the empty workspace. */
  stackedLayoutActive: boolean
  creationLayoutActive: boolean
  sidebarOpen: boolean
}

export type LeftTitlebarChromeLayout = {
  shouldMount: boolean
  isFloating: boolean
}

export function resolveLeftTitlebarChromeLayout({
  workspaceChromeActive,
  stackedLayoutActive,
  creationLayoutActive,
  sidebarOpen
}: LeftTitlebarChromeLayoutInput): LeftTitlebarChromeLayout {
  const shouldMount = workspaceChromeActive || stackedLayoutActive || creationLayoutActive
  return {
    shouldMount,
    // The list folded: the header floats over the page's top row, which keeps its place.
    isFloating: shouldMount && !sidebarOpen
  }
}
