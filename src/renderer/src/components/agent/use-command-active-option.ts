import { useLayoutEffect, type RefObject } from 'react'

/** Keeps the combobox's active ID in sync with the mounted option that CmdK highlights. */
export function useCommandActiveOption(
  root: RefObject<HTMLDivElement | null>,
  keyboardTarget?: RefObject<string | null>
): void {
  useLayoutEffect(() => {
    const command = root.current
    if (!command) {
      return
    }
    const input =
      command.querySelector<HTMLInputElement>('[cmdk-input]') ??
      command.closest('[data-agent-launch-picker]')?.querySelector<HTMLInputElement>('[cmdk-input]')
    if (!input) {
      return
    }
    const synchronizeActiveOption = () => {
      const list = command.querySelector<HTMLElement>('[cmdk-list]')
      if (!list || input.getAttribute('aria-controls') !== list.id) {
        return
      }
      const selected = list.querySelector<HTMLElement>(
        '[cmdk-item][aria-selected="true"]:not([aria-disabled="true"])'
      )
      const id = selected?.id || null
      // cmdk can read the previously highlighted DOM row before React commits the new selection.
      if (input.getAttribute('aria-activedescendant') !== id) {
        if (id) {
          input.setAttribute('aria-activedescendant', id)
        } else {
          input.removeAttribute('aria-activedescendant')
        }
      }
      if (
        selected &&
        keyboardTarget &&
        keyboardTarget.current !== null &&
        id !== keyboardTarget.current
      ) {
        keyboardTarget.current = null
        selected.scrollIntoView({ block: 'nearest', inline: 'nearest' })
      }
    }
    const observer = new MutationObserver(synchronizeActiveOption)
    observer.observe(command, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['aria-selected', 'aria-disabled']
    })
    observer.observe(input, {
      attributes: true,
      attributeFilter: ['aria-activedescendant', 'aria-controls']
    })
    synchronizeActiveOption()
    return () => observer.disconnect()
  }, [root, keyboardTarget])
}
