import { useState, type FormEvent } from 'react'

/** The panel's one-line form for a new task in this conversation. */
export function useNewConversationTask(add: (title: string) => Promise<unknown>): {
  open: boolean
  setOpen: (open: boolean) => void
  title: string
  setTitle: (title: string) => void
  submit: (event: FormEvent) => Promise<void>
} {
  const [open, setOpen] = useState(false)
  const [title, setTitle] = useState('')
  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    const trimmed = title.trim()
    if (!trimmed) {
      return
    }
    setTitle('')
    setOpen(false)
    await add(trimmed)
  }
  return { open, setOpen, title, setTitle, submit }
}
