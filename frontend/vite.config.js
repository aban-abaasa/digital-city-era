import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'path'
import { fileURLToPath } from 'url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

// Lists every browser asset emitted by the build so the service worker
// (public/sw.js) can store lazy chunks, styles, images, fonts and other
// bundled files for offline use before a portal is first opened.
const assetManifestPlugin = () => ({
  name: 'asset-manifest',
  apply: 'build',
  generateBundle(_, bundle) {
    const files = Object.keys(bundle)
      .filter((name) => /\.(js|css|svg|png|jpe?g|webp|avif|gif|ico|woff2?|ttf|otf|wasm|json)$/.test(name))
      .map((name) => encodeURI(`/${name}`));
    this.emitFile({ type: 'asset', fileName: 'asset-manifest.json', source: JSON.stringify({ files }) });
  }
});

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  // Load environment variables
  const env = loadEnv(mode, process.cwd(), '');
  const isAdminMode = env.ADMIN_MODE === 'true';
  
  return {
    plugins: [react(), assetManifestPlugin()],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, './src'),
        'src': path.resolve(__dirname, './src'),
        // Force all cross-project imports to use this app's copies of React
        // and shared UI libs, preventing the "two copies of React" hook error.
        'react':           path.resolve(__dirname, './node_modules/react'),
        'react-dom':       path.resolve(__dirname, './node_modules/react-dom'),
        'react/jsx-runtime': path.resolve(__dirname, './node_modules/react/jsx-runtime'),
        'react/jsx-dev-runtime': path.resolve(__dirname, './node_modules/react/jsx-dev-runtime'),
        'lucide-react':    path.resolve(__dirname, './node_modules/lucide-react'),
        'sonner':          path.resolve(__dirname, './node_modules/sonner'),
      },
      dedupe: ['react', 'react-dom', 'lucide-react', 'sonner'],
    },
    server: {
      host: '0.0.0.0', // Listen on all network interfaces
      port: isAdminMode ? 7780 : 7779, // Admin portal runs on 7780, regular on 7779
      https: isAdminMode ? true : false, // Force HTTPS for admin portal
      strictPort: false, // Allow fallback to other ports if busy
      headers: isAdminMode ? {
        'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
        'X-XSS-Protection': '1; mode=block',
        'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline';",
      } : {},
    },
    // Define global constants
    define: {
      __DEV__: mode === 'development',
      __PROD__: mode === 'production',
    },
    // Ensure environment variables are available
    envPrefix: ['VITE_', 'REACT_APP_']
  }
})
