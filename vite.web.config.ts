import { markdownParserAliases } from './config/build-plugins/markdown-parser-exports'
import { existsSync, realpathSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { createKatexWoff2OnlyPlugin } from './config/build-plugins/katex-woff2-only'
import { createMinifyLocaleJsonPlugin } from './config/build-plugins/minify-locale-json'
import { createPdfjsViewerAssetsPlugin } from './config/build-plugins/pdfjs-viewer-assets'
import { createViteCacheRetentionPlugin } from './config/build-plugins/vite-cache-retention'
import {
  ignoreIneffectiveDynamicImport,
  RENDERER_CHUNK_SIZE_WARNING_LIMIT_KB
} from './config/build-plugins/rollup-warning-filter'
import { reactPluginOptions } from './config/build-plugins/react-compiler'
import {
  createDarkBuildMarkerPlugin,
  darkBuildDefinesWithFold,
  layoutOwnerSwitchFoldPlugins
} from './config/build-plugins/layout-owner-switch-fold'
import { resolveBuildSourceCommit } from './config/scripts/build-identity/build-source-commit.mjs'

function resolveWorktreePeerDir(anchorPkg: string, peerPkg: string): string {
  const realAnchor = realpathSync(resolve('node_modules', anchorPkg))
  // Scoped package lives at .../node_modules/@scope/name; unscoped at .../node_modules/name.
  const peerNodeModules = anchorPkg.startsWith('@')
    ? dirname(dirname(realAnchor))
    : dirname(realAnchor)
  const candidate = resolve(peerNodeModules, peerPkg)
  if (existsSync(candidate)) {
    return realpathSync(candidate)
  }
  const direct = resolve('node_modules', peerPkg)
  return existsSync(direct) ? realpathSync(direct) : direct
}

// Nested git worktrees can walk up into an ancestor repo's node_modules (different pnpm store)
// for unhoisted peers, duplicating React or ProseMirror singletons across chunks at runtime.
const worktreeSingletonAliases: Record<string, string> = {
  react: realpathSync(resolve('node_modules/react')),
  'react-dom': realpathSync(resolve('node_modules/react-dom')),
  '@dnd-kit/core': realpathSync(resolve('node_modules/@dnd-kit/core')),
  '@dnd-kit/utilities': resolveWorktreePeerDir('@dnd-kit/core', '@dnd-kit/utilities'),
  '@tiptap/pm': realpathSync(resolve('node_modules/@tiptap/pm')),
  '@tiptap/react': realpathSync(resolve('node_modules/@tiptap/react')),
  '@tiptap/core': resolveWorktreePeerDir('@tiptap/react', '@tiptap/core'),
  'prosemirror-state': resolveWorktreePeerDir('@tiptap/pm', 'prosemirror-state'),
  'prosemirror-view': resolveWorktreePeerDir('@tiptap/pm', 'prosemirror-view'),
  'prosemirror-model': resolveWorktreePeerDir('@tiptap/pm', 'prosemirror-model'),
  'prosemirror-transform': resolveWorktreePeerDir('@tiptap/pm', 'prosemirror-transform')
}

export default defineConfig({
  root: resolve('src/renderer'),
  cacheDir: resolve('.cache/vite/web'),
  // Resolve assets relatively for reverse-proxy pairing prefixes such as /knotport/web-index.html.
  base: './',
  plugins: [
    ...layoutOwnerSwitchFoldPlugins(),
    createDarkBuildMarkerPlugin(),
    react(reactPluginOptions()),
    tailwindcss(),
    createKatexWoff2OnlyPlugin(),
    createMinifyLocaleJsonPlugin(),
    createPdfjsViewerAssetsPlugin(),
    createViteCacheRetentionPlugin()
  ],
  define: {
    KNOTPORT_BUILD_COMMIT: JSON.stringify(resolveBuildSourceCommit()),
    ...darkBuildDefinesWithFold()
  },
  resolve: {
    dedupe: [
      'react',
      'react-dom',
      '@dnd-kit/core',
      '@dnd-kit/sortable',
      '@dnd-kit/utilities',
      '@tiptap/core',
      '@tiptap/pm',
      '@tiptap/react',
      'prosemirror-state',
      'prosemirror-view',
      'prosemirror-model',
      'prosemirror-transform',
      'zustand',
      'i18next',
      'react-i18next'
    ],
    alias: {
      ...markdownParserAliases,
      ...worktreeSingletonAliases,
      // Pin the browser-safe UMD entry so an unpatched package.json cannot bundle lib/addon-ligatures.mjs (which imports node:diagnostics_channel).
      '@xterm/addon-ligatures': resolve(
        'node_modules/@xterm/addon-ligatures/lib/addon-ligatures.js'
      ),
      '@renderer': resolve('src/renderer/src'),
      '@': resolve('src/renderer/src'),
      // The Tauri desktop shell runs the real preload table (src/preload/desktop-api.ts) over knotportd.
      electron: resolve('src/renderer/src/web/preload-api/desktop-host/electron-renderer-shim.ts')
    }
  },
  build: {
    outDir: resolve('out/web'),
    emptyOutDir: true,
    reportCompressedSize: false,
    chunkSizeWarningLimit: RENDERER_CHUNK_SIZE_WARNING_LIMIT_KB,
    // Avoid preloading non-critical lazy chunks on boot so WKWebView parses only the initial entry.
    modulePreload: {
      polyfill: false,
      resolveDependencies: () => []
    },
    target: 'es2020',
    rollupOptions: {
      input: resolve('src/renderer/web-index.html'),
      onwarn: ignoreIneffectiveDynamicImport,
      output: {
        // Match electron.vite.config.ts default chunking so Rolldown never introduces circular-chunk TDZ cycles in WebKit.
        charset: 'ascii'
      }
    }
  },
  worker: {
    format: 'es',
    rollupOptions: {
      output: { charset: 'ascii' }
    }
  }
})
