// Imported first by knotportd's entries (esbuild runs it first); the built Electron main and daemon drop
// the same keys from their banner (config/build-plugins/inherited-knotport-identity-banner.ts).
import { dropInheritedKnotportIdentityEnv } from './inherited-knotport-identity-env'

dropInheritedKnotportIdentityEnv()
