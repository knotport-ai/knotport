// The three ways to take an account away, least first, and why one can't be used here.
import type { Translate } from '@/i18n/use-translate'
import type { ContextConnectionSummary } from '../../../../../shared/context-adapters/types'

export const REVOKE_LEVELS = ['principal', 'this_computer', 'provider'] as const
export type RevokeLevel = (typeof REVOKE_LEVELS)[number]

export type RevokeChoice = {
  level: RevokeLevel
  title: string
  consequence: string
  /** Set when it can't be done from here: why, in place of the consequence. */
  refused?: string
  /** Where the owner does it instead. */
  link?: { label: string; url: string }
}

const GITHUB_APPLICATIONS = 'https://github.com/settings/applications'

export function isHostGitHub(
  connection: Pick<ContextConnectionSummary, 'connectorId' | 'hostSignIn'>
): boolean {
  return connection.connectorId === 'github' && connection.hostSignIn === true
}

export function revokeChoices(
  {
    connection,
    name,
    hasPrincipals,
    signOutRefused
  }: {
    connection: Pick<ContextConnectionSummary, 'connectorId' | 'hostSignIn'>
    name: string
    hasPrincipals: boolean
    /** What the host said when it couldn't sign the account out. */
    signOutRefused: string | null
  },
  t: Translate
): RevokeChoice[] {
  const provider: Pick<RevokeChoice, 'refused' | 'link'> =
    connection.connectorId === 'gmail' && connection.hostSignIn
      ? {}
      : connection.connectorId === 'github'
        ? {
            refused: t(
              'settings.connections.revoke.githubElsewhere',
              'GitHub can’t be revoked from here. Open GitHub → Settings → Applications to revoke GitHub CLI.'
            ),
            link: {
              label: t('settings.connections.revoke.openGitHub', 'Open GitHub'),
              url: GITHUB_APPLICATIONS
            }
          }
        : {
            refused: t(
              'settings.connections.revoke.elsewhere',
              '{{name}} can’t be revoked from here. Revoke it in your {{name}} settings.',
              { name }
            )
          }
  return [
    {
      level: 'principal',
      title: t('settings.connections.revoke.onePrincipal', 'Stop one bot or agent'),
      consequence: t(
        'settings.connections.revoke.onePrincipalNote',
        'Turns its access off. The account stays signed in.'
      ),
      ...(hasPrincipals
        ? {}
        : {
            refused: t(
              'settings.connections.revoke.noPrincipal',
              'No bot or agent can use this account now.'
            )
          })
    },
    {
      level: 'this_computer',
      title: t('settings.connections.revoke.thisComputer', 'Sign out on this computer'),
      consequence: connection.hostSignIn
        ? t(
            'settings.connections.revoke.thisComputerNote',
            'Removes the sign-in here for every bot, every agent and your terminal.'
          )
        : t(
            'settings.connections.revoke.knotportOnlyNote',
            'Removes the sign-in from Knotport for every bot and agent.'
          ),
      ...(signOutRefused ? { refused: signOutRefused } : {})
    },
    {
      level: 'provider',
      title: t('settings.connections.revoke.provider', 'Revoke at {{name}}', { name }),
      consequence: t(
        'settings.connections.revoke.providerNote',
        'Signs out here and ends Knotport’s access at {{name}}, so no copy of the sign-in works anywhere.',
        { name }
      ),
      ...provider
    }
  ]
}
