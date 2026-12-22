// The page a waiting connector write opens: who asks, what it does, and every argument it runs with.
import { useEffect, useState, type ReactNode } from 'react'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import { ShieldAlert } from 'lucide-react-native'
import { writeApprovalDetails } from '../../../../src/shared/context-adapters/write-approval-details'
import { ListGroup } from '../../components/list/ListGroup'
import { SheetHeader } from '../../components/nav-bar/SheetHeader'
import { ConfirmContent } from '../../components/sheets/ConfirmModal'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { radii, spacing, type } from '../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import type { PhoneWriteApproval } from './phone-write-approval-operations'
import type { PhoneWriteApprovals } from './use-phone-write-approvals'

export function MobileWriteApprovalContent({
  request,
  onAnswer,
  onClose
}: {
  request: PhoneWriteApproval
  onAnswer: (approved: boolean) => void
  onClose: () => void
}) {
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)
  const t = useMobileTranslation()
  return (
    <ConfirmContent
      media={
        <View style={styles.tile}>
          <View style={styles.tileWash} />
          <ShieldAlert size={24} strokeWidth={2} color={colors.statusAmber} />
        </View>
      }
      title={t('bots.writeApproval.title', '{{asker}} wants to make a change', {
        asker: request.requesterLabel ?? t('bots.writeApproval.agent', 'An agent')
      })}
      message={request.summary}
      details={
        <ListGroup>
          {writeApprovalDetails(request, t).map((detail) => (
            <View key={detail.field} style={styles.detail}>
              <Text style={styles.label}>{detail.label}</Text>
              <Text selectable style={styles.value}>
                {detail.value}
              </Text>
            </View>
          ))}
        </ListGroup>
      }
      cancelLabel={t('bots.writeApproval.decline', 'Decline')}
      onCancelPress={() => onAnswer(false)}
      confirmLabel={t('bots.writeApproval.approveOnce', 'Approve once')}
      onConfirm={() => onAnswer(true)}
      onCancel={onClose}
    />
  )
}

export function useWriteApprovalPage(
  approvals: PhoneWriteApprovals,
  pager: { page: string | null; open: (page: 'write') => void; close: () => void }
): { review: (request: PhoneWriteApproval) => void; page: ReactNode } {
  const styles = useThemedStyles(stylesSheet)
  const t = useMobileTranslation()
  const [reviewing, setReviewing] = useState<PhoneWriteApproval | null>(null)
  const { page: pagerPage, open: openPage, close: closePage } = pager
  // Answered here or elsewhere: the request stays drawn while its page slides away.
  const gone =
    reviewing !== null && !approvals.requests.some((request) => request.id === reviewing.id)
  useEffect(() => {
    if (gone && pagerPage === 'write') {
      closePage()
    }
  }, [gone, pagerPage, closePage])
  return {
    review: (request) => {
      setReviewing(request)
      openPage('write')
    },
    page: reviewing ? (
      <View style={styles.page}>
        <SheetHeader title="" onBack={{ label: t('common.back', 'Back'), onPress: closePage }} />
        <ScrollView showsVerticalScrollIndicator={false}>
          <MobileWriteApprovalContent
            request={reviewing}
            onAnswer={(approved) => {
              if (!approvals.deciding) {
                void approvals.decide(reviewing, approved)
              }
            }}
            onClose={closePage}
          />
        </ScrollView>
      </View>
    ) : null
  }
}

const stylesSheet = themedStyleSheet((colors) => ({
  page: { flex: 1, backgroundColor: colors.sheetSurface },
  tile: {
    width: 48,
    height: 48,
    borderRadius: radii.control,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden'
  },
  tileWash: { ...StyleSheet.absoluteFill, opacity: 0.16, backgroundColor: colors.statusAmber },
  detail: { paddingHorizontal: spacing.md, paddingVertical: spacing.sm, gap: spacing.xs },
  label: { ...type.rowSubtitle, color: colors.textSecondary },
  value: { ...type.emptyBody, color: colors.textPrimary }
}))
