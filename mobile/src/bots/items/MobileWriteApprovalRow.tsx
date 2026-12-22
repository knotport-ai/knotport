import { View } from 'react-native'
import { Shield } from 'lucide-react-native'
import { ListRow } from '../../components/list/ListGroup'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import { MobileBotRowAge } from './MobileBotItemRow'
import { NeedsYouChips } from './MobileBotNeedsYouChips'
import type { PhoneWriteApproval } from './phone-write-approval-operations'

/** A connector write waiting on the owner. Approving takes the page, which shows every argument;
 *  declining needs none of them. */
export function MobileWriteApprovalRow({
  request,
  title,
  now,
  disabled,
  onOpen,
  onDecline
}: {
  request: PhoneWriteApproval
  title: string
  now: number
  disabled: boolean
  onOpen: () => void
  onDecline?: () => void
}) {
  const colors = useMobileColors()
  const t = useMobileTranslation()
  const review = t('bots.accessRequest.review', 'Review')
  return (
    <View>
      <ListRow
        title={title}
        emphasis="content"
        subtitle={request.summary}
        subtitleLines={3}
        leading={<Shield size={17} strokeWidth={2.1} color={colors.agentQuestion} />}
        accessory={<MobileBotRowAge at={request.createdAt} now={now} />}
        disabled={disabled}
        accessibilityRole="button"
        accessibilityLabel={t('bots.needs.actionFor', '{{action}}: {{title}}', {
          action: review,
          title: request.summary
        })}
        onPress={onOpen}
      />
      <NeedsYouChips
        choices={[
          { key: 'review', label: review, onPress: onOpen },
          ...(onDecline
            ? [
                {
                  key: 'decline',
                  label: t('bots.writeApproval.decline', 'Decline'),
                  quiet: true,
                  onPress: onDecline
                }
              ]
            : [])
        ]}
        title={request.summary}
        disabled={disabled}
      />
    </View>
  )
}
