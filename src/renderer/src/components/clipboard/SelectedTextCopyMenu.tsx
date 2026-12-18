import React from 'react'
import { createPortal } from 'react-dom'
import { Copy } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { addViewportSizeChangeListener } from '@/lib/window-activity/viewport-size-change-listener'
import { addAppKeyListener, removeAppKeyListener } from '@/lib/keyboard/app-keyboard-router'

type SelectedTextCopyMenuProps = {
  children: React.ReactNode
  className?: string
  statusBar?: boolean
}

type MenuState = {
  x: number
  y: number
  text: string
}

const MENU_WIDTH = 144
const MENU_HEIGHT = 36
const MENU_MARGIN = 8

function getSelectionTextInside(container: HTMLElement): string {
  const selection = window.getSelection()
  if (!selection || selection.rangeCount === 0) {
    return ''
  }

  const anchorNode = selection.anchorNode
  const focusNode = selection.focusNode
  if (!anchorNode || !focusNode) {
    return ''
  }

  if (!container.contains(anchorNode) || !container.contains(focusNode)) {
    return ''
  }

  return selection.toString().trim()
}

export function SelectedTextCopyMenu({
  children,
  statusBar = false,
  className
}: SelectedTextCopyMenuProps): React.JSX.Element {
  const t = useTranslate()
  const [menu, setMenu] = React.useState<MenuState | null>(null)

  React.useEffect(() => {
    if (!menu) {
      return
    }

    const close = (): void => setMenu(null)
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        close()
      }
    }

    window.addEventListener('pointerdown', close)
    addAppKeyListener('keydown', handleKeyDown)
    window.addEventListener('scroll', close, true)
    // Reveal repaint emits size-unchanged resize events; only real viewport changes should close the menu.
    const removeViewportListener = addViewportSizeChangeListener(close)
    return () => {
      window.removeEventListener('pointerdown', close)
      removeAppKeyListener('keydown', handleKeyDown)
      window.removeEventListener('scroll', close, true)
      removeViewportListener()
    }
  }, [menu])

  const handleContextMenu = React.useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      const selectedText = getSelectionTextInside(event.currentTarget)
      if (!selectedText) {
        return
      }

      // Stop card-menu propagation; portal outside transformed hovercards to keep coordinates correct.
      event.preventDefault()
      event.stopPropagation()
      event.nativeEvent.stopImmediatePropagation()
      setMenu({
        text: selectedText,
        x: Math.max(
          MENU_MARGIN,
          Math.min(event.clientX, window.innerWidth - MENU_WIDTH - MENU_MARGIN)
        ),
        y: Math.max(
          MENU_MARGIN,
          Math.min(event.clientY, window.innerHeight - (statusBar ? 48 : MENU_HEIGHT) - MENU_MARGIN)
        )
      })
    },
    [statusBar]
  )

  const handleCopy = React.useCallback(() => {
    if (!menu) {
      return
    }
    void window.api.ui.writeClipboardText(menu.text)
    setMenu(null)
  }, [menu])

  return (
    <div className={className} onContextMenuCapture={handleContextMenu}>
      {children}
      {menu &&
        createPortal(
          <div
            className={
              statusBar
                ? 'status-popover fixed z-[100] min-w-36'
                : 'knotport-popover-glass fixed z-[100] min-w-36 rounded-[12px] p-1 text-popover-foreground'
            }
            style={{ left: menu.x, top: menu.y }}
            onPointerDown={(event) => event.stopPropagation()}
          >
            <button
              type="button"
              className={
                statusBar
                  ? 'flex h-8 w-full cursor-default items-center gap-2 rounded-[9px] px-2.5 text-[12.5px] outline-hidden hover:bg-accent focus:bg-accent'
                  : 'flex w-full cursor-default items-center gap-2 rounded-[7px] px-2 py-1 text-left text-[12px] font-[450] leading-5 outline-hidden hover:bg-accent focus:bg-accent'
              }
              onClick={handleCopy}
            >
              <Copy className="size-3.5 text-muted-foreground" />
              {t('auto.components.SelectedTextCopyMenu.9b40d7b018', 'Copy')}
            </button>
          </div>,
          document.body
        )}
    </div>
  )
}
