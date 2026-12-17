#!/usr/bin/env node

import { resolveIdentity } from '../../release/publication/mac-signing-policy.mjs'

const required = ['APPLE_TEAM_ID', 'CSC_NAME']
if (
  !process.env.APPLE_KEYCHAIN_PROFILE?.trim() ||
  process.env.APPLE_ID ||
  process.env.APPLE_APP_SPECIFIC_PASSWORD
) {
  required.push('APPLE_ID', 'APPLE_APP_SPECIFIC_PASSWORD')
}
if (process.env.CSC_LINK) {
  required.push('CSC_KEY_PASSWORD')
}
const missing = required.filter((key) => !process.env[key]?.trim())
if (missing.length) {
  throw new Error(`Missing macOS release variables: ${missing.join(', ')}`)
}
resolveIdentity(process.env.CSC_NAME)
