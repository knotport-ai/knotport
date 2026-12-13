import { useShortcutKeyDetails } from '@/lib/keyboard/useShortcutLabel'

export function useFloatingTerminalShortcutDetails() {
  // New tab opens a terminal in this panel, so it labels New Terminal when it has a binding.
  const newTabShortcut = useShortcutKeyDetails('tab.new')
  const newTerminalTabShortcut = useShortcutKeyDetails('tab.newTerminal')
  const newTerminalShortcut =
    newTabShortcut.keys.length > 0 ? newTabShortcut : newTerminalTabShortcut
  const newBrowserShortcut = useShortcutKeyDetails('tab.newBrowser')
  const newMarkdownShortcut = useShortcutKeyDetails('tab.newMarkdown')
  const openMarkdownShortcut = useShortcutKeyDetails('tab.openMarkdown')
  const closeShortcut = useShortcutKeyDetails('tab.close')

  return {
    newTerminalShortcut,
    newBrowserShortcut,
    newMarkdownShortcut,
    openMarkdownShortcut,
    closeShortcut
  }
}
