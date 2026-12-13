import { agentMessageSenderName } from '../../../../../shared/agent-session/journal/agent-session-message-source'
import type { PeerMailSender } from '../../../../../shared/rpc-contract/orchestration/orchestration-peer-mail-params'

/** The card's sender for mail from a paired Knotport, kept on the message: its label is the party, named by
 *  what that Knotport sent. Display only; the sender's fields grant nothing here. */
export function peerMailSenderSnapshot(
  label: string,
  sender: PeerMailSender | undefined
): string | undefined {
  if (!sender) {
    return undefined
  }
  const host = agentMessageSenderName(sender.computer)
  return JSON.stringify({
    version: 1,
    sender: {
      party: { address: label, terminalHandle: null, knotportSessionId: null },
      name: agentMessageSenderName(sender.bot?.name ?? sender.name ?? label),
      ...(sender.agent ? { agent: sender.agent } : {}),
      ...(sender.bot ? { bot: true } : {}),
      ...(host ? { host } : {})
    }
  })
}
