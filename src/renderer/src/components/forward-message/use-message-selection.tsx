import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import {
  canShare,
  toggleRange,
  transcript,
  type BatchAction,
  type BatchMessage
} from './message-batch'
import { ForwardBatchDialog } from './ForwardBatchDialog'
import { AgentHandoffDialog } from './AgentHandoffDialog'

export type SelectionMenu = {
  selectable: (id: string) => boolean
  shareable: (id: string) => boolean
  enter: (id: string) => void
  open: (action: BatchAction, id: string) => void
}
type Snapshot = { action: BatchAction; messages: readonly BatchMessage[]; scope: string }
export function useMessageSelection({
  messages,
  scope,
  source,
  focus,
  root,
  active = true
}: {
  messages: readonly BatchMessage[] | (() => readonly BatchMessage[])
  scope: string
  source: string
  focus?: () => void
  root?: RefObject<HTMLElement | null>
  active?: boolean
}) {
  const t = useTranslate()
  const [selection, setSelection] = useState<{
    scope: string
    ids: ReadonlySet<string>
    anchor: string | null
  } | null>(null)
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null)
  const resolve = useCallback(
    () =>
      (typeof messages === 'function' ? messages() : messages).filter(
        (m) => m.selectable !== false
      ),
    [messages]
  )
  const mode = selection?.scope === scope
  const eligible = useMemo(() => (mode || snapshot ? resolve() : []), [mode, snapshot, resolve])
  const byId = useMemo(() => new Map(eligible.map((item) => [item.id, item])), [eligible])
  const getRow = useCallback(
    (id: string) => (mode ? byId.get(id) : resolve().find((m) => m.id === id)),
    [mode, byId, resolve]
  )
  const selected = useMemo(
    () => (mode ? eligible.filter((m) => selection.ids.has(m.id)) : []),
    [mode, selection, eligible]
  )
  const selectedIds = useMemo(() => new Set(selected.map((m) => m.id)), [selected])
  const anchor = useRef<{ id: string; top: number } | null>(null)
  const rowFor = useCallback(
    (id: string) =>
      Array.from(
        root?.current?.querySelectorAll<HTMLElement>('[data-native-chat-message-id]') ?? []
      ).find((row) => row.dataset.nativeChatMessageId === id),
    [root]
  )
  const remember = useCallback(
    (id: string) => {
      const node = rowFor(id)
      anchor.current = node ? { id, top: node.getBoundingClientRect().top } : null
    },
    [rowFor]
  )
  const restore = useCallback(() => {
    const point = anchor.current
    anchor.current = null
    if (!point) {
      return
    }
    // A virtualized native row may have remounted when the selection gutter appeared.
    const node = rowFor(point.id)
    const scroll = node?.closest<HTMLElement>('[data-native-chat-scroll],[data-group-chat-scroll]')
    if (node && scroll) {
      scroll.scrollTop += node.getBoundingClientRect().top - point.top
    }
  }, [rowFor])
  const cancel = useCallback(() => {
    if (selection?.anchor) {
      remember(selection.anchor)
    }
    setSnapshot(null)
    setSelection(null)
    requestAnimationFrame(() => {
      if (!root?.current || root.current.getClientRects().length) {
        focus?.()
      }
      restore()
    })
  }, [selection, remember, focus, restore, root])
  if (selection && !mode) {
    setSelection(null)
  }

  useEffect(() => {
    if (!mode || !active || snapshot) {
      return
    }
    const escape = (event: KeyboardEvent) => {
      if (
        event.key !== 'Escape' ||
        event.defaultPrevented ||
        event.isComposing ||
        (event.target instanceof Element && event.target.closest('[role="dialog"],[role="menu"]'))
      ) {
        return
      }
      event.preventDefault()
      cancel()
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [mode, active, snapshot, cancel])
  const enter = useCallback(
    (id: string) => {
      if (!getRow(id)) {
        return
      }
      remember(id)
      setSelection({ scope, ids: new Set([id]), anchor: id })
      requestAnimationFrame(restore)
    },
    [scope, getRow, remember, restore]
  )
  const toggle = (id: string, shift = false) => {
    if (!mode || !getRow(id)) {
      return
    }
    const range = shift ? selection.anchor : null
    const ids = toggleRange(eligible, selectedIds, id, range)
    if (!ids) {
      toast.error(t('batch.limit', 'Select up to 50 messages.'))
      return
    }
    setSelection({ scope, ids, anchor: range ?? id })
  }
  const copy = async () => {
    if (!selected.length) {
      return
    }
    const text = transcript(selected)
    try {
      const write = window.api?.ui?.writeClipboardText
      await (write ? write(text) : navigator.clipboard.writeText(text))
      toast.success(
        selected.length === 1
          ? t('conversations.selectionBar.copiedOne', 'Copied message')
          : t('conversations.selectionBar.copiedMany', 'Copied {{count}} messages', {
              count: selected.length
            })
      )
      cancel()
    } catch {
      toast.error(t('batch.copyError', 'Could not copy messages.'))
    }
  }
  const open = (action: BatchAction, id?: string) => {
    const items = id ? resolve().filter((m) => m.id === id) : selected
    if (canShare(items)) {
      setSnapshot({ action, messages: items, scope })
    }
  }
  const menu: SelectionMenu = {
    enter,
    open,
    selectable: (id) => !!getRow(id),
    shareable: (id) => {
      const row = getRow(id)
      return !!row && canShare([row])
    }
  }
  const valid =
    snapshot?.scope === scope &&
    snapshot.messages.every((item) =>
      eligible.some(
        (m) =>
          m.id === item.id &&
          m.body === item.body &&
          !m.encrypted &&
          (m.media === item.media ||
            (m.media?.length === item.media?.length &&
              m.media?.every((file, index) => {
                const original = item.media?.[index]
                return (
                  original &&
                  original.name === file.name &&
                  original.kind === file.kind &&
                  original.mimeType === file.mimeType &&
                  original.dataUrl === file.dataUrl
                )
              })))
      )
    )
  if (snapshot && !valid) {
    setSnapshot(null)
  }
  const dialogProps = valid
    ? {
        batch: { source, messages: snapshot.messages },
        close: () => setSnapshot(null),
        complete: cancel
      }
    : null
  return {
    mode,
    selectedIds,
    toggle,
    menu,
    cancel,
    copy,
    clear: () => setSelection({ scope, ids: new Set(), anchor: null }),
    shareable: canShare(selected),
    forward: () => open('forward'),
    handoff: () => open('handoff'),
    dialog:
      dialogProps &&
      (snapshot?.action === 'forward' ? (
        <ForwardBatchDialog {...dialogProps} />
      ) : (
        <AgentHandoffDialog {...dialogProps} />
      ))
  }
}
