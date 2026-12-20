import type { AgentSessionAccountKind } from '../../../../../../shared/agent-session/failures/agent-session-availability'
import { useCallback, useEffect, useMemo, useRef } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useAppStore } from '@/store/index'
import {
  readWslHostChatOfferForLaunch,
  useWslHostChatOfferSettingUp
} from '@/lib/agent-session/launch/structured-chat-wsl-host-offer'
import { useNativeChatHostSetup } from '../../host-access/native-chat-host-setup'
import {
  nativeChatAgySignedOutBeforeSend,
  nativeChatCurrentFailure,
  nativeChatSignInAccount
} from '../../host-access/native-chat-sign-in-account'
import { useAntigravityChatAuthDetection } from '@/runtime/provider-accounts/sign-in/antigravity-chat-auth-detection'
import { useAntigravityChatSignIn } from '@/components/provider-accounts/use-antigravity-chat-sign-in'
import { isAntigravityGoogleMethod } from '@/components/provider-accounts/antigravity-chat-runtime-sign-in-policy'
import { useNativeChatAvailabilityNotice } from './use-native-chat-availability-notice'
import { structuredSessionNotices } from './native-chat-structured-session-notices'
import { structuredAgentSessionHostPlace } from '../../pane/ownership/use-structured-agent-session-host-label'
import type { NativeChatStructuredViewProps } from '../../native-chat-view-types'
import type { useNativeChatProvisionalLaunch } from '../../host-access/use-native-chat-provisional-launch'
import type { useStructuredNativeChatSubmitReveal } from '../../pane/actions/use-structured-native-chat-submit-reveal'
import type { useStructuredAgentSession } from '../../session/structured/use-structured-agent-session'
import type { NativeChatInterruptedContinuation } from '../../usage/NativeChatInterruptedContinue'
import type { NativeChatViewState } from '../../session/status/native-chat-view-state'
import type { StructuredAgentSessionReadFailureNotice } from './structured-agent-session-read-failure-notice'
import type { useNativeChatInstallSlot } from '../../host-access/NativeChatInstallSlot'
import type { useNativeChatHostSendGate } from '../../host-access/use-native-chat-host-send-gate'
import type { NativeChatComposerNotice } from '../../composer/controls/native-chat-composer-notice'
import type { AgentSessionFailureFact } from '../../../../../../shared/agent-session/failures/agent-session-failure'
import {
  openProviderSignInSettings,
  type NativeChatSignInIntent
} from './use-native-chat-sign-in-intent'
import { nativeChatNotSignedInSentence } from '../../host-access/native-chat-sign-in-notice'
import { structuredAgentLabel } from '@/lib/agent-session/launch/structured-agent-session-launch-label'
import { useTranslate } from '../../../../i18n/use-translate'
import { rowsBesideStreamedText } from '../../../../../../shared/agent-session/view/structured-agent-session-streamed-text-rows'
import { unresolvedItemWrite } from './bot-item-write-notice'

export function useNativeChatStructuredPaneNotices({
  botChat,
  props,
  ownerWorktreeId,
  provisionalLaunch,
  submits,
  startFailures,
  controller,
  continuation,
  deliveryNotices,
  agentLabel,
  viewState,
  readFailure,
  composerError,
  install,
  sessionActive = false,
  hostSendGate,
  hostNotice,
  kickoffSignIn,
  signInIntent,
  openModelPicker
}: {
  botChat?: boolean
  props: Omit<NativeChatStructuredViewProps, 'mode'>
  ownerWorktreeId: string | null
  provisionalLaunch: ReturnType<typeof useNativeChatProvisionalLaunch>
  submits: ReturnType<typeof useStructuredNativeChatSubmitReveal>
  startFailures: readonly AgentSessionFailureFact[]
  controller: ReturnType<typeof useStructuredAgentSession>
  continuation: NativeChatInterruptedContinuation
  deliveryNotices: Parameters<typeof useNativeChatAvailabilityNotice>[0]['deliveryNotices']
  agentLabel: string
  viewState: NativeChatViewState
  readFailure: StructuredAgentSessionReadFailureNotice | null
  composerError: Parameters<typeof structuredSessionNotices>[0]['composerError']
  install: ReturnType<typeof useNativeChatInstallSlot>
  sessionActive?: boolean
  hostSendGate: ReturnType<typeof useNativeChatHostSendGate>
  /** The account a new bot's refused kickoff needs signed in, which its setup card offers. */
  kickoffSignIn?: { account?: AgentSessionAccountKind } | null
  hostNotice: NativeChatComposerNotice | null
  signInIntent: NativeChatSignInIntent
  openModelPicker: () => void
}) {
  const t = useTranslate()
  const launch = { ...provisionalLaunch, retry: submits.retryLaunch }
  const kickoffOwed = kickoffSignIn != null
  const details = provisionalLaunch.failure?.details
  const { demandModelCatalog } = controller.optionSurface
  const installing = install.slot.kind === 'install'
  // A listing read before Knotport installed the agent said it was missing; read again once installed.
  const wasInstalling = useRef(installing)
  useEffect(() => {
    if (wasInstalling.current && !installing) {
      demandModelCatalog?.()
    }
    wasInstalling.current = installing
  }, [installing, demandModelCatalog])
  const launchFailed = provisionalLaunch.lifecycle === 'failed'
  const { retryLaunch } = submits
  // Stable so the setup context only changes with its own state, not every streamed token.
  const onRechecked = useCallback(() => {
    demandModelCatalog?.()
    if (launchFailed) {
      retryLaunch()
    }
  }, [demandModelCatalog, launchFailed, retryLaunch])
  // A Google-method Antigravity chat hears agy is signed out before its first send; advisory, as
  // the host's other verdicts: Send isn't held, since a login agy gets elsewhere isn't seen at once.
  const antigravityHost = install.antigravityAuth?.host ?? null
  const detection = useAntigravityChatAuthDetection(antigravityHost)
  const antigravitySignIn = useAntigravityChatSignIn(antigravityHost)
  const agySignedOut =
    !sessionActive &&
    isAntigravityGoogleMethod(detection?.method) &&
    detection?.agySignedOut &&
    antigravitySignIn.auth !== 'signedIn'
  // Failures are status and turn rows, so a streamed reply's text revision keeps the last walk.
  const structureRows = rowsBesideStreamedText(controller.journalItems)
  const sendFailure = useMemo(
    () =>
      signInIntent.active ? nativeChatCurrentFailure(structureRows, controller.submissions) : null,
    [signInIntent.active, structureRows, controller.submissions]
  )
  const rawUnavailable =
    controller.unavailable ?? nativeChatAgySignedOutBeforeSend(agySignedOut, controller.submissions)
  const { sendSignIn } = controller
  const requestedSendSignIn =
    signInIntent.active && sendSignIn && (!sendSignIn.agent || sendSignIn.agent === props.agent)
      ? sendSignIn
      : null
  const ignoreIdleAgyVerdict =
    props.agent === 'antigravity' && sessionActive && rawUnavailable?.reason === 'notSignedIn'
  const unavailable = useMemo(() => {
    const signIn = requestedSendSignIn ?? (sendFailure?.kind === 'notSignedIn' ? sendFailure : null)
    return signIn
      ? { reason: 'notSignedIn' as const, account: signIn.account }
      : ignoreIdleAgyVerdict
        ? null
        : rawUnavailable
  }, [requestedSendSignIn, sendFailure, ignoreIdleAgyVerdict, rawUnavailable])
  // The host names which account is signed out; a managed-account sign-in can't fix the system one.
  const account = useMemo(
    () =>
      nativeChatSignInAccount({
        unavailable,
        launchDetails: details,
        items: structureRows,
        submissions: controller.submissions,
        kickoff: kickoffSignIn
      }),
    [unavailable, details, structureRows, controller.submissions, kickoffSignIn]
  )
  const setup = useNativeChatHostSetup({
    ...props,
    worktreeId: ownerWorktreeId,
    account,
    failure: provisionalLaunch.failure,
    catalogSignedOut: props.agent === 'claude' && unavailable?.reason === 'notSignedIn',
    startFailures,
    journalItems: controller.journalItems,
    onRechecked
  })
  const availability = useNativeChatAvailabilityNotice({
    // While Install or the sign-in strip shows, it already says what is missing and offers the fix.
    unavailable: installing || install.signIn ? null : unavailable,
    setup,
    signInRequested: signInIntent.active,
    agent: props.agent,
    wslDistro: continuation.view.wslDistro,
    launchFailure: provisionalLaunch.lifecycle === 'failed' ? provisionalLaunch.failure : null,
    journalItems: controller.journalItems,
    submissions: controller.submissions,
    deliveryNotices
  })
  const wslHostOffer = useAppStore(
    useShallow((s) => readWslHostChatOfferForLaunch(s, provisionalLaunch, ownerWorktreeId))
  )
  const wslHostOfferSettingUp = useWslHostChatOfferSettingUp(wslHostOffer?.distro)
  // While Install shows, it says what to do; a start failure's "send again" or Retry can't help.
  const notices = structuredSessionNotices(
    {
      launch: installing ? { ...launch, lifecycle: null } : launch,
      agentLabel,
      hostName: structuredAgentSessionHostPlace(
        continuation.view.remoteHost,
        continuation.view.hostLabel,
        t
      ),
      // Said once: on the pane when the failure took it, else in the composer's notices.
      sessionError:
        viewState.kind !== 'error' && readFailure
          ? readFailure.text
          : sendSignIn
            ? null
            : controller.error,
      readRefusal: viewState.kind !== 'error' && readFailure ? controller.readRefusal : undefined,
      composerError: composerError ?? continuation.continueError,
      setup,
      availability,
      hostPermission: hostSendGate.notice,
      wslHostOffer,
      wslHostOfferSettingUp
    },
    t
  )
  const trackingFailed = useMemo(
    () => botChat && unresolvedItemWrite(structureRows),
    [botChat, structureRows]
  )
  if (trackingFailed) {
    notices.push({
      key: 'item-tracking',
      kind: 'error',
      text: t(
        'bots.needs.trackingFailed',
        'Connection lost. The item change was not saved. After reconnecting, ask the bot to check existing items before retrying.'
      )
    })
  }
  if (hostNotice) {
    notices.push(hostNotice)
  }
  // One Sign in on screen: while the composer's notice or Antigravity's sign-in strip has it,
  // transcript rows only say what wasn't sent.
  const alternate =
    signInIntent.alternate ??
    (sendSignIn?.agent &&
    sendSignIn.agent === signInIntent.agent &&
    sendSignIn.agent !== props.agent
      ? sendSignIn.agent
      : null)
  const switchModel = {
    label: t('components.native-chat.signInNotice.switchModel', 'Switch model'),
    onClick: openModelPicker
  }
  if (alternate) {
    notices.push({
      key: 'provider-switch-sign-in',
      kind: 'error',
      text: nativeChatNotSignedInSentence(structuredAgentLabel(alternate), t),
      signIn: {
        signedIn: false,
        button: {
          label: t('components.native-chat.signInNotice.signIn', 'Sign in'),
          description: t('components.native-chat.install.openAgentSettings', 'Open Settings'),
          busy: false,
          onClick: () => openProviderSignInSettings(props.target, alternate)
        }
      }
    })
  }
  // Existing launch failures stay in the transcript until this chat explicitly asks to recover.
  const shown = notices.flatMap((notice) => {
    const signInNotice =
      notice.signIn ||
      (notice.key === 'availability' && unavailable?.reason === 'notSignedIn') ||
      (notice.key === 'launch' && details?.reason === 'notSignedIn')
    if (!signInNotice) {
      return [notice]
    }
    if (
      kickoffOwed ||
      notice.signIn?.signedIn ||
      (!signInIntent.active && notice.key !== 'provider-switch-sign-in') ||
      (notice.key === 'launch' && availability && unavailable?.reason === 'notSignedIn')
    ) {
      return []
    }
    return [
      {
        ...notice,
        signIn: notice.signIn ?? {
          signedIn: false,
          button: {
            label: t('components.native-chat.signInNotice.signIn', 'Sign in'),
            description: t('components.native-chat.install.openAgentSettings', 'Open Settings'),
            busy: false,
            onClick: () => openProviderSignInSettings(props.target, props.agent)
          }
        },
        action: switchModel,
        onDismiss: signInIntent.dismiss
      }
    ]
  })
  const signInInComposer =
    install.signIn !== null || shown.some((notice) => notice.signIn !== undefined)
  const rowSetup = useMemo(() => ({ ...setup, signInInComposer }), [setup, signInInComposer])
  return { setup: rowSetup, notices: shown }
}
