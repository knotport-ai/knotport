import { useId, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Popover, PopoverTrigger } from '@/components/ui/popover'
import { useTranslate } from '@/i18n/use-translate'
import type { BotConnectorRowFrameProps } from './bot-connector-row-parts'

export type BotConnectorManagementContent = {
  /** The connection summary defaults to the row's subtitle. */
  connection?: ReactNode
  access?: ReactNode
  actions?: ReactNode
  status?: BotConnectorRowFrameProps['status']
}

export type ConnectorFact = { label: string; value: ReactNode }

export function ConnectorFacts({ rows }: { rows: readonly ConnectorFact[] }): React.JSX.Element {
  return (
    <dl className="grid gap-2.5 text-xs leading-5">
      {rows.map(({ label, value }) => (
        <div key={label} className="grid min-w-0 grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-x-3">
          <dt className="text-muted-foreground [overflow-wrap:anywhere]">{label}</dt>
          <dd className="min-w-0 [overflow-wrap:anywhere]">{value}</dd>
        </div>
      ))}
    </dl>
  )
}

function ManagementSection({
  title,
  children
}: {
  title: string
  children: ReactNode
}): React.JSX.Element {
  const id = useId()
  return (
    <section
      aria-labelledby={id}
      className="grid min-w-0 gap-2.5 border-t border-settings-divider py-3.5"
    >
      <h3 id={id} className="text-sm font-semibold">
        {title}
      </h3>
      {children}
    </section>
  )
}

export function BotConnectorManagement({
  props
}: {
  props: BotConnectorRowFrameProps
}): React.JSX.Element {
  const t = useTranslate()
  const { detail, fix, actions, menuPopover } = props
  const { accounts, add, addAccount, link, update, stop, remove } = actions ?? {}
  const summary = detail?.connection === undefined ? props.description : detail.connection
  const secondaryActions = [link, add, addAccount, update, stop].filter((action) => action != null)
  return (
    <div className="mt-3">
      <ManagementSection title={t('bots.connector.management.connection', 'Connection')}>
        {typeof summary === 'string' ? (
          <p className="text-xs leading-5 text-muted-foreground [overflow-wrap:anywhere]">
            {summary}
          </p>
        ) : (
          summary
        )}
        {fix && !fix.listOnly ? (
          <Button
            variant="outline"
            size="xs"
            className="h-auto min-h-6 max-w-full justify-self-start whitespace-normal [overflow-wrap:anywhere]"
            disabled={fix.disabled}
            onClick={fix.onClick}
          >
            {fix.label}
          </Button>
        ) : null}
      </ManagementSection>
      <ManagementSection title={t('bots.connector.management.access', 'Access')}>
        {detail?.access ?? (
          <p className="text-xs leading-5 text-muted-foreground">
            {t(
              'bots.connector.management.accessUnavailable',
              'Access settings are unavailable for this connection.'
            )}
          </p>
        )}
      </ManagementSection>
      <ManagementSection title={t('bots.connector.management.actions', 'Actions')}>
        {detail?.actions}
        {accounts || secondaryActions.length > 0 || remove ? (
          <div className="-ml-1.5 flex min-w-0 flex-wrap gap-1 empty:hidden">
            {accounts && menuPopover ? (
              <Popover open={menuPopover.open} onOpenChange={menuPopover.onOpenChange}>
                <PopoverTrigger asChild>
                  <Button
                    variant="ghost"
                    size="xs"
                    className="h-auto min-h-6 max-w-full whitespace-normal"
                  >
                    {accounts.label}
                  </Button>
                </PopoverTrigger>
                {menuPopover.content}
              </Popover>
            ) : accounts ? (
              <Button variant="ghost" size="xs" onClick={accounts.onClick}>
                {accounts.label}
              </Button>
            ) : null}
            {secondaryActions.map((action) => (
              <Button
                key={action.label}
                variant="ghost"
                size="xs"
                className="h-auto min-h-6 max-w-full whitespace-normal"
                onClick={action.onClick}
              >
                {action.label}
              </Button>
            ))}
            {remove ? (
              <Button
                variant="ghost-destructive"
                size="xs"
                className="h-auto min-h-6 max-w-full whitespace-normal"
                disabled={remove.disabled}
                onClick={remove.onSelect}
              >
                {remove.label}
              </Button>
            ) : null}
          </div>
        ) : fix && !fix.listOnly ? (
          <p className="text-xs leading-5 text-muted-foreground">
            {t(
              'bots.connector.management.actionsAfterSetup',
              'More actions are available once the connection is ready.'
            )}
          </p>
        ) : null}
      </ManagementSection>
    </div>
  )
}
