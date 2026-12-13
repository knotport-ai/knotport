import { useEffect, useState } from 'react'
import type React from 'react'
import { ChevronDown } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { ButtonGroup } from '@/components/ui/button-group'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { CLOSE_ALL_CONTEXT_MENUS_EVENT } from '@/lib/overlay-interaction/close-all-context-menus'
import { useTranslate } from '@/i18n/use-translate'

export type AiVaultSessionResumeChoice = {
  key: string
  label: string
  /** Shown on the main button when this choice leads; defaults to `label`. */
  shortLabel?: string
  icon: React.ReactNode
  disabled?: boolean
  /** Extra explanation on the menu item. */
  hint?: React.ReactNode
  onSelect: () => void
}

/** One button for the leading choice, with every choice one click away in its menu. */
export function AiVaultSessionResumeSplitButton({
  choices
}: {
  choices: readonly AiVaultSessionResumeChoice[]
}): React.JSX.Element | null {
  const t = useTranslate()
  const [menuOpen, setMenuOpen] = useState(false)

  // Why: the details wrapper's pointerdown stopPropagation hides this click from other menus' outside-dismiss.
  useEffect(() => {
    if (!menuOpen) {
      return
    }
    const closeMenu = (): void => setMenuOpen(false)
    window.addEventListener(CLOSE_ALL_CONTEXT_MENUS_EVENT, closeMenu)
    return () => window.removeEventListener(CLOSE_ALL_CONTEXT_MENUS_EVENT, closeMenu)
  }, [menuOpen])

  const primary = choices.find((choice) => !choice.disabled) ?? choices[0]
  if (!primary) {
    return null
  }
  const mainButton = (
    <Button
      type="button"
      size="toolbar"
      disabled={primary.disabled}
      draggable={false}
      aria-label={primary.label}
      onClick={(event) => {
        event.stopPropagation()
        primary.onSelect()
      }}
    >
      {primary.icon}
      {primary.shortLabel ?? primary.label}
    </Button>
  )

  return (
    <ButtonGroup className="shrink-0">
      <Tooltip>
        <TooltipTrigger asChild>{mainButton}</TooltipTrigger>
        <TooltipContent side="top" sideOffset={4}>
          {primary.label}
        </TooltipContent>
      </Tooltip>
      {/* A 1px gap between the halves reads as the divider in both themes. */}
      {choices.length > 1 ? <span aria-hidden className="w-px" /> : null}
      {choices.length > 1 ? (
        <DropdownMenu
          open={menuOpen}
          onOpenChange={(open) => {
            if (open) {
              window.dispatchEvent(new Event(CLOSE_ALL_CONTEXT_MENUS_EVENT))
            }
            setMenuOpen(open)
          }}
        >
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              size="icon-toolbar"
              draggable={false}
              aria-label={t(
                'auto.components.right.sidebar.AiVaultSessionDetails.moreResumeOptions',
                'More ways to resume'
              )}
              onClick={(event) => event.stopPropagation()}
            >
              <ChevronDown className="size-3.5" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            {choices.map((choice) => {
              const item = (
                <DropdownMenuItem
                  key={choice.key}
                  disabled={choice.disabled}
                  onSelect={choice.onSelect}
                >
                  {choice.icon}
                  {choice.label}
                </DropdownMenuItem>
              )
              return choice.hint ? (
                <Tooltip key={choice.key}>
                  <TooltipTrigger asChild>{item}</TooltipTrigger>
                  <TooltipContent side="right" sideOffset={8}>
                    {choice.hint}
                  </TooltipContent>
                </Tooltip>
              ) : (
                item
              )
            })}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </ButtonGroup>
  )
}
