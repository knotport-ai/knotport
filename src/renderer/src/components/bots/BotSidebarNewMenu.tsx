import React, { useState } from 'react'
import { Download, LayoutTemplate, Link2, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { openBotShareLink } from './sharing/bot-share-receive-open'
import { openBotTemplates } from './templates/bot-templates-open'
import { HatchingEgg } from './avatar-studio/HatchingEgg'

const BOT_MENU_ROW = 'flex items-center gap-2 whitespace-nowrap'
const BOT_MENU_ICON = 'size-4 [stroke-width:1.6]!'

export function BotSidebarNewMenu({
  open,
  onOpenChange,
  onNewBot,
  onImport
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onNewBot: () => void
  onImport: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [lit, setLit] = useState(false)
  const newBotLabel = t('bots.section.newBot', 'New bot')
  return (
    <DropdownMenu open={open} onOpenChange={onOpenChange}>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="ghost" size="page-action">
          <Plus aria-hidden />
          <span>{newBotLabel}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        surface="status"
        side="bottom"
        align="end"
        sideOffset={6}
        className="max-w-none"
      >
        {/* A menu item is focused while the pointer or the keyboard is on it: the egg hatches then. */}
        <DropdownMenuItem
          onSelect={onNewBot}
          onFocus={() => setLit(true)}
          onBlur={() => setLit(false)}
        >
          <span className={cn(BOT_MENU_ROW, 'w-full')}>
            <HatchingEgg hatched={lit} className="size-4" />
            {newBotLabel}
            <span className="ml-auto pl-6 text-muted-foreground">
              {t('bots.section.startFromScratch', 'Start from scratch')}
            </span>
          </span>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => openBotTemplates()}>
          <span className={BOT_MENU_ROW}>
            <LayoutTemplate className={BOT_MENU_ICON} />
            {t('bots.templates.browse', 'Browse templates')}
          </span>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => openBotShareLink(null)}>
          <span className={BOT_MENU_ROW}>
            <Link2 className={BOT_MENU_ICON} />
            {t('bots.share.receive.fromLinkMenu', 'From a link…')}
          </span>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={onImport}>
          <span className={BOT_MENU_ROW}>
            <Download className={BOT_MENU_ICON} />
            {t('bots.import.menu', 'Import from another app…')}
          </span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
