import { defineConfig, loadEnv, type Plugin } from 'vite';

declare const process: {
  cwd(): string;
  readonly env: Readonly<Record<string, string | undefined>>;
};

const PORTAL_SDK_SCRIPTS: Record<string, { readonly src: string; readonly target: string }> = {
  poki: {
    src: 'https://game-cdn.poki.com/scripts/v2/poki-sdk.js',
    target: 'poki',
  },
  crazygames: {
    src: 'https://sdk.crazygames.com/crazygames-sdk-v3.js',
    target: 'crazygames',
  },
};

function portalSdkInjectPlugin(mode: string): Plugin {
  const spec = PORTAL_SDK_SCRIPTS[mode];
  return {
    name: 'apex-portal-sdk-inject',
    transformIndexHtml(html) {
      if (mode === 'test-unlock') {
        const tag = '<meta name="apex-build" content="test-unlock" />';
        return html.replace('</head>', `    ${tag}\n  </head>`);
      }
      if (!spec) return html;
      const tags = [
        `<meta name="apex-platform" content="${spec.target}" />`,
        `<script src="${spec.src}"></script>`,
      ].join('\n    ');
      return html.replace('</head>', `    ${tags}\n  </head>`);
    },
  };
}

function vercelAnalyticsGatePlugin(enabled: boolean): Plugin {
  const virtualId = '\0apex-vercel-analytics-noop';
  return {
    name: 'apex-vercel-analytics-gate',
    enforce: 'pre',
    resolveId(id) {
      if (!enabled && id === '@vercel/analytics') return virtualId;
      return null;
    },
    load(id) {
      if (id === virtualId) return 'export function inject() {}\n';
      return null;
    },
  };
}

export default defineConfig(({ mode }) => {
  const isPortalOrTest = mode === 'poki' || mode === 'crazygames' || mode === 'test-unlock';
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  // Opt-in strictly for Vercel-hosted web builds; never enabled on standalone, Poki, CrazyGames, or test builds.
  const enableVercelAnalytics =
    !isPortalOrTest &&
    (process.env['VITE_ENABLE_VERCEL_ANALYTICS'] === 'true' ||
      env['VITE_ENABLE_VERCEL_ANALYTICS'] === 'true');

  return {
    // Relative asset paths required for CrazyGames / Poki subpath iframe hosting.
    base: './',
    define: {
      __APEX_TEST_UNLOCK__: JSON.stringify(mode === 'test-unlock'),
      __APEX_VERCEL_ANALYTICS__: JSON.stringify(enableVercelAnalytics),
    },
    plugins: [portalSdkInjectPlugin(mode), vercelAnalyticsGatePlugin(enableVercelAnalytics)],
    build: {
      outDir:
        mode === 'poki' || mode === 'crazygames' || mode === 'test-unlock' || mode === 'vercel'
          ? `dist-${mode}`
          : 'dist',
      assetsDir: 'assets',
    },
  };
});
