import { ListeningMenuItem } from '../listening/ListeningMenuItem'
import React from 'react'
import { Cloud, Download, LayoutTemplate, Link2, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { openBotShareLink } from './sharing/bot-share-receive-open'
import { openBotTemplates } from './templates/bot-templates-open'

// The + menu's rows only: 28px tall (a 20px line in the item's own 4px padding), roomier than other menus.
const BOT_MENU_ROW = 'flex min-h-5 items-center gap-2'

export function BotSidebarNewMenu({
  open,
  onOpenChange,
  onNewBot,
  onConnectOpenAiDot,
  onImport
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onNewBot: () => void
  onConnectOpenAiDot?: () => void
  onImport: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const newBotLabel = t('bots.section.newBot', 'New bot')
  return (
    <DropdownMenu open={open} onOpenChange={onOpenChange}>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              className="shrink-0"
              aria-label={newBotLabel}
            >
              <Plus className="size-3" />
            </Button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent side="bottom" sideOffset={6}>
          {newBotLabel}
        </TooltipContent>
      </Tooltip>
      <DropdownMenuContent side="top" align="end" sideOffset={6}>
        <ListeningMenuItem />
        <DropdownMenuItem onSelect={onNewBot}>
          <span className={BOT_MENU_ROW}>
            <Plus className="size-3.5" />
            {t('bots.section.startFromScratch', 'Start from scratch')}
          </span>
        </DropdownMenuItem>
        {onConnectOpenAiDot ? (
          <DropdownMenuItem onSelect={onConnectOpenAiDot}>
            <span className={BOT_MENU_ROW}>
              <Cloud className="size-3.5" />
              {t('bots.section.connectOpenAiDot', 'Connect OpenAI Dot…')}
            </span>
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => openBotTemplates()}>
          <span className={BOT_MENU_ROW}>
            <LayoutTemplate className="size-3.5" />
            {t('bots.templates.browse', 'Browse templates')}
          </span>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => openBotShareLink(null)}>
          <span className={BOT_MENU_ROW}>
            <Link2 className="size-3.5" />
            {t('bots.share.receive.fromLinkMenu', 'From a link…')}
          </span>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={onImport}>
          <span className={BOT_MENU_ROW}>
            <Download className="size-3.5" />
            {t('bots.import.menu', 'Import from another app…')}
          </span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
