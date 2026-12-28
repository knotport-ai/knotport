import { useId } from 'react'
import { BotToolSecretRows } from '@/components/bots/BotToolSecretRows'
import { Skeleton } from '@/components/ui/skeleton'
import { useTranslate } from '@/i18n/use-translate'

/** A labelled field of a server's launch form. */
export function McpLaunchField({
  label,
  children
}: {
  label: string
  children: (id: string) => React.ReactNode
}): React.JSX.Element {
  const id = useId()
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-settings-detail text-muted-foreground">
        {label}
      </label>
      {children(id)}
    </div>
  )
}

/** How many saved values a server has, never the values. */
export type McpSecretRowPlaces = { count: number; saved: boolean }

/** The form's own labels and field heights until the server's details are read. */
export function McpLaunchFieldsPlaceholder({
  command,
  secrets
}: {
  command: boolean
  secrets: McpSecretRowPlaces
}): React.JSX.Element {
  const t = useTranslate()
  const field = (): React.JSX.Element => <Skeleton shape="control" className="h-7" />
  return (
    <div className="space-y-3 py-4">
      <McpLaunchField label={t('settings.mcpServers.launch.name', 'Name')}>{field}</McpLaunchField>
      {command ? (
        <>
          <McpLaunchField label={t('settings.mcpServers.launch.command', 'Command')}>
            {field}
          </McpLaunchField>
          <McpLaunchField label={t('settings.mcpServers.launch.args', 'Arguments')}>
            {field}
          </McpLaunchField>
        </>
      ) : (
        <McpLaunchField label={t('settings.mcpServers.connection.url', 'URL')}>
          {field}
        </McpLaunchField>
      )}
      <McpLaunchField
        label={
          command
            ? t('settings.mcpServers.launch.env', 'Environment')
            : t('settings.mcpServers.connection.headers', 'Headers')
        }
      >
        {() => (
          // The real rows, unseen, so the note under them wraps as it will.
          <div className="relative">
            <Skeleton shape="control" className="absolute inset-0" />
            <div inert className="invisible">
              <BotToolSecretRows
                kind={command ? 'variable' : 'header'}
                dense
                locked
                rows={Array.from({ length: secrets.count }, (_, index) => ({
                  id: String(index),
                  key: '',
                  value: '',
                  configured: secrets.saved
                }))}
                onChange={() => {}}
              />
            </div>
          </div>
        )}
      </McpLaunchField>
      <span role="status" className="sr-only">
        {t('settings.mcpServers.launch.loading', 'Reading server details…')}
      </span>
    </div>
  )
}
