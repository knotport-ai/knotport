// 3-step server-selects UCP capability intersection algorithm matching `knotport-server` PR 7b
// (`docs/api-phase7b.md` & `UCP-KNOTPORT-NETWORK-DESIGN.md` §1.4).
import {
  UCP_SUPPORTED_VERSIONS,
  type UcpCapability,
  type UcpPaymentHandlerDescriptor,
  type UcpProfile
} from './ucp-wire'

export type CapabilityMap = Readonly<Record<string, readonly UcpCapability[]>>

export type CapabilityIntersectionInput = {
  businessProfile: Pick<UcpProfile, 'ucp'>
  platformProfile: Pick<UcpProfile, 'ucp'>
  /** Optional explicit set of business-supported protocol versions. Defaults to businessProfile.ucp.version + UCP_SUPPORTED_VERSIONS. */
  businessSupportedVersions?: readonly string[]
  /** Optional required capability for the requested operation; if missing, returns `capabilities_incompatible`. */
  requiredCapability?: string
  /** Optional fallback URL for `version_unsupported` or `capabilities_incompatible`. */
  continueUrl?: string | null
}

export type CapabilityIntersectionSuccess = {
  ok: true
  version: string
  capabilities: Record<string, UcpCapability[]>
  paymentHandlers: Record<string, UcpPaymentHandlerDescriptor[]>
  prunedExtensions: string[]
}

export type CapabilityIntersectionFailure = {
  ok: false
  errorCode: 'version_unsupported' | 'capabilities_incompatible'
  httpStatus: 200 | 422
  message: string
  continueUrl: string | null
  activeCapabilities: Record<string, UcpCapability[]>
}

export type CapabilityIntersectionResult =
  | CapabilityIntersectionSuccess
  | CapabilityIntersectionFailure

const UCP_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/

function isValidUcpDate(value: string): boolean {
  return UCP_DATE_PATTERN.test(value)
}

function normalizeExtends(extendsField: UcpCapability['extends']): readonly string[] {
  if (!extendsField) {
    return []
  }
  return Array.isArray(extendsField) ? extendsField : [extendsField]
}

function selectHighestMutualVersion(
  businessEntries: readonly UcpCapability[],
  platformEntries: readonly UcpCapability[]
): UcpCapability | null {
  const platformVersions = new Set<string>()
  for (const entry of platformEntries) {
    if (isValidUcpDate(entry.version)) {
      platformVersions.add(entry.version)
    }
  }

  let best: UcpCapability | null = null
  for (const entry of businessEntries) {
    if (!isValidUcpDate(entry.version) || !platformVersions.has(entry.version)) {
      continue
    }
    if (!best || entry.version > best.version) {
      best = entry
    }
  }
  return best
}

function intersectPaymentHandlers(
  businessHandlers: Readonly<Record<string, readonly UcpPaymentHandlerDescriptor[]>> | undefined,
  platformHandlers: Readonly<Record<string, readonly UcpPaymentHandlerDescriptor[]>> | undefined
): Record<string, UcpPaymentHandlerDescriptor[]> {
  if (!businessHandlers) {
    return {}
  }
  // If platform does not restrict payment_handlers, advertise all business handlers.
  const hasPlatformFilter =
    platformHandlers !== undefined && Object.keys(platformHandlers).length > 0
  const result: Record<string, UcpPaymentHandlerDescriptor[]> = {}
  for (const [name, entries] of Object.entries(businessHandlers)) {
    if (!hasPlatformFilter) {
      result[name] = entries.map((entry) => ({ ...entry }))
      continue
    }
    const platformEntries = platformHandlers[name]
    if (!platformEntries || platformEntries.length === 0) {
      continue
    }
    const platformVersions = new Set(platformEntries.map((entry) => entry.version))
    const matched = entries.filter((entry) => platformVersions.has(entry.version))
    if (matched.length > 0) {
      result[name] = matched.map((entry) => ({ ...entry }))
    }
  }
  return result
}

/**
 * Executes the normative 3-step server-selects UCP capability intersection:
 * 1. Verify protocol version overlap (`YYYY-MM-DD`).
 * 2. Intersect capabilities by name and select the highest mutual `YYYY-MM-DD` version.
 * 3. Fixed-point prune orphaned extensions whose `extends` parent(s) are all absent.
 */
export function computeUcpCapabilityIntersection(
  input: CapabilityIntersectionInput
): CapabilityIntersectionResult {
  const continueUrl = input.continueUrl ?? null
  const platformVersion = input.platformProfile.ucp.version
  const supportedVersions = new Set<string>(
    input.businessSupportedVersions ?? [
      input.businessProfile.ucp.version,
      ...UCP_SUPPORTED_VERSIONS
    ]
  )

  // Step 0: Protocol version verification
  if (!isValidUcpDate(platformVersion) || !supportedVersions.has(platformVersion)) {
    return {
      ok: false,
      errorCode: 'version_unsupported',
      httpStatus: 422,
      message: `Platform UCP version "${platformVersion}" is not supported by this resource.`,
      continueUrl,
      activeCapabilities: {}
    }
  }

  // Step 1 & 2: Name intersection + highest mutual YYYY-MM-DD version selection
  const businessCaps = input.businessProfile.ucp.capabilities ?? {}
  const platformCaps = input.platformProfile.ucp.capabilities ?? {}
  const active = new Map<string, UcpCapability>()

  for (const [name, businessEntries] of Object.entries(businessCaps)) {
    const platformEntries = platformCaps[name]
    if (!platformEntries || platformEntries.length === 0) {
      continue
    }
    const best = selectHighestMutualVersion(businessEntries, platformEntries)
    if (best) {
      active.set(name, { ...best })
    }
  }

  // Step 3: Fixed-point orphan extension pruning
  const prunedExtensions: string[] = []
  let changed = true
  while (changed) {
    changed = false
    for (const [name, cap] of active.entries()) {
      const parents = normalizeExtends(cap.extends)
      if (parents.length === 0) {
        continue
      }
      const hasActiveParent = parents.some((parent) => active.has(parent))
      if (!hasActiveParent) {
        active.delete(name)
        prunedExtensions.push(name)
        changed = true
      }
    }
  }

  const capabilities: Record<string, UcpCapability[]> = {}
  for (const [name, cap] of active.entries()) {
    capabilities[name] = [cap]
  }

  if (input.requiredCapability && !active.has(input.requiredCapability)) {
    return {
      ok: false,
      errorCode: 'capabilities_incompatible',
      httpStatus: 200,
      message: `Required capability "${input.requiredCapability}" is not in the active intersection.`,
      continueUrl,
      activeCapabilities: capabilities
    }
  }

  const paymentHandlers = intersectPaymentHandlers(
    input.businessProfile.ucp.payment_handlers,
    input.platformProfile.ucp.payment_handlers
  )

  return {
    ok: true,
    version: platformVersion,
    capabilities,
    paymentHandlers,
    prunedExtensions
  }
}
