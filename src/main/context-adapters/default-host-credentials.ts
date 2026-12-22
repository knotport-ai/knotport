import { githubHostCredentials } from './github-host-credentials'
import { googleHostCredentials } from './google-host-credentials'
import type { HostCredentials } from './host-credential-resolver'
import { linearHostCredentials } from './linear-host-credentials'

/** Timneh and the read-only Slack history token have no store on the host, so the vault keeps them. */
export function defaultHostCredentials(): HostCredentials {
  return {
    github: githubHostCredentials(),
    linear: linearHostCredentials(),
    gmail: googleHostCredentials('gmail'),
    google_calendar: googleHostCredentials('calendar'),
    google_drive: googleHostCredentials('files')
  }
}
