import type React from 'react'
import { Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { SettingsGroupHeader } from '../section-layout/SettingsGroup'

/** A list built like Connectors: its title with Add, then its rows on an open list; a row's page
 *  (`page`) takes the list's place, so the title steps aside and the card goes flat. */
export function BotConnectorList({
  title,
  onAdd,
  page = null,
  settingsPage = false,
  openList = false,
  notices,
  connectors = false,
  children
}: {
  title: string
  onAdd: (() => void) | null
  settingsPage?: boolean
  page?: string | null
  openList?: boolean
  connectors?: boolean
  /** Between the title and the card. */
  notices?: React.ReactNode
  children: React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const add = onAdd ? (
    <Button
      variant={connectors ? 'default' : 'ghost'}
      size="xs"
      onClick={onAdd}
      aria-label={
        connectors ? t('bots.connector.management.addConnector', 'Add connector') : undefined
      }
    >
      <Plus />
      {t('bots.connectors.add', 'Add')}
    </Button>
  ) : null
  return (
    <>
      {page === null ? (
        <>
          {settingsPage ? (
            <SettingsGroupHeader
              title={title}
              action={add}
              className="items-center border-b border-settings-divider pb-2 [&_h3]:text-sm"
            />
          ) : (
            <div
              className={cn(
                'flex items-center justify-between gap-2',
                openList ? 'mx-3 border-b border-settings-divider pb-2' : 'pr-1 pb-1 pl-3.25'
              )}
            >
              <h3
                data-connector-heading={connectors ? '' : undefined}
                tabIndex={connectors ? -1 : undefined}
                className="text-sm font-semibold"
              >
                {title}
              </h3>
              {add}
            </div>
          )}
          {notices}
        </>
      ) : null}
      {/* The same rows either way, so a page and its dialogs keep their state. */}
      <div
        data-page={page !== null}
        className={cn(
          !settingsPage && 'px-1 data-[page=true]:px-0',
          settingsPage && page === null && '-mx-2',
          !openList && page === null && 'rounded-xl bg-surface-raised py-1 shadow-surface-raised'
        )}
      >
        {children}
      </div>
    </>
  )
}
