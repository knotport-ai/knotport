import type React from 'react'

/** ↑ and ↓ move between a list's buttons. */
export function moveRowFocus(event: React.KeyboardEvent<HTMLElement>): void {
  const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0
  if (step === 0) {
    return
  }
  const rows: (Element | null)[] = [...event.currentTarget.querySelectorAll('button')]
  const next = rows[rows.indexOf(document.activeElement) + step]
  if (next instanceof HTMLElement) {
    event.preventDefault()
    next.focus()
  }
}
