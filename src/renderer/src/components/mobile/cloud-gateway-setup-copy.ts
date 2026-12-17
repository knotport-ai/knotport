import { useTranslate } from '@/i18n/use-translate'
import type {
  CloudGatewayInstallStep,
  CloudGatewayInstallFailure
} from '../../../../shared/gateway/cloud-gateway-install'

export function useCloudGatewaySetupCopy(): {
  steps: Record<CloudGatewayInstallStep, string>
  reasons: Record<CloudGatewayInstallFailure, string>
} {
  const t = useTranslate()
  const steps: Record<CloudGatewayInstallStep, string> = {
    connecting: t('components.mobile.gateways.setup.connecting', 'Connecting to the server…'),
    checking: t('components.mobile.gateways.setup.checking', 'Checking the server…'),
    uploading: t('components.mobile.gateways.setup.uploading', 'Uploading the gateway…'),
    installing: t(
      'components.mobile.gateways.setup.installing',
      'Installing and starting. This can take a few minutes…'
    ),
    linking: t('components.mobile.gateways.setup.linking', 'Linking this computer…')
  }
  const reasons: Record<CloudGatewayInstallFailure, string> = {
    ssh: t(
      'components.mobile.gateways.failure.ssh',
      'Could not sign in to the server. Check its address, user name and sign-in method, then try again.'
    ),
    'ssh-auth': t(
      'components.mobile.gateways.failure.sshAuth',
      'The server did not accept this sign-in. Enter the password, or choose a private key, then try again. Check the user name too.'
    ),
    'ssh-refused': t(
      'components.mobile.gateways.failure.sshRefused',
      'The server is reachable, but nothing answers on this SSH port. Check the port, and that SSH is running on the server.'
    ),
    'ssh-host-name': t(
      'components.mobile.gateways.failure.sshHostName',
      'This server name was not found. Check the spelling, or enter its IP address.'
    ),
    'ssh-unreachable': t(
      'components.mobile.gateways.failure.sshUnreachable',
      'The server did not answer. Check that it is on. For a Tailscale or private address, check that this computer is on that network.'
    ),
    'ssh-host-key': t(
      'components.mobile.gateways.failure.sshHostKey',
      'The server’s identity could not be confirmed. Connect to it once with ssh in a terminal, check its key, then try again.'
    ),
    'ssh-cancelled': t(
      'components.mobile.gateways.failure.sshCancelled',
      'Sign-in was cancelled. Try again when you are ready.'
    ),
    disk: t(
      'components.mobile.gateways.failure.disk',
      'The server’s disk is full or nearly full. Free at least 600 MB there, then try again. Nothing was installed.'
    ),
    platform: t(
      'components.mobile.gateways.failure.platform',
      'This server can’t run the gateway. Use one with 64-bit (x86) Linux and systemd, such as Ubuntu or Debian.'
    ),
    memory: t(
      'components.mobile.gateways.failure.memory',
      'This server has too little free memory. Stop something on it, or use one with 2 GB or more.'
    ),
    sudo: t(
      'components.mobile.gateways.failure.sudo',
      'This step needs administrator rights on the server. Enter the account’s sudo password below and try again, or sign in as root.'
    ),
    packages: t(
      'components.mobile.gateways.failure.packages',
      'A needed package could not be installed. Automatic setup needs Debian or Ubuntu with internet access; on other systems install it yourself, then try again.'
    ),
    'web-server': t(
      'components.mobile.gateways.failure.webServer',
      'Another website already uses this server’s ports 80 and 443. Enter the server’s Tailscale or private address as the gateway address below, which doesn’t need those ports, or use a different server.'
    ),
    address: t(
      'components.mobile.gateways.failure.address',
      'Phones can’t reach this address. Enter the server’s public IP, domain, or its Tailscale or private IP as the gateway address below.'
    ),
    'package-missing': t(
      'components.mobile.gateways.failure.packageMissing',
      'This copy of Knotport doesn’t include the server package. Reinstall or update Knotport, then try again.'
    ),
    start: t(
      'components.mobile.gateways.failure.start',
      'The gateway was installed but did not start, so it was turned off again. Try again; if it repeats, send us the details below.'
    ),
    unreachable: t(
      'components.mobile.gateways.failure.unreachable',
      'The gateway is running but can’t be reached. Open TCP ports 80 and 443 in the server’s firewall and in your cloud provider’s console, then try again.'
    ),
    'unreachable-private': t(
      'components.mobile.gateways.failure.unreachablePrivate',
      'The gateway is running, but this computer can’t reach the address below. Check that both are on the same Tailscale or private network and that the server’s firewall allows this port, then try again.'
    ),
    busy: t(
      'components.mobile.gateways.failure.busy',
      'Another installation is running, or the server already runs its own Knotport service. Wait a moment and try again, or use a different server or account.'
    ),
    failed: t(
      'components.mobile.gateways.failure.failed',
      'Installation did not finish. Check the server and try again.'
    )
  }

  return { steps, reasons }
}
