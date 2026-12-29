import { defineConfig, type Plugin } from 'vite';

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
      if (!spec) return html;
      const tags = [
        `<meta name="apex-platform" content="${spec.target}" />`,
        `<script src="${spec.src}"></script>`,
      ].join('\n    ');
      return html.replace('</head>', `    ${tags}\n  </head>`);
    },
  };
}

export default defineConfig(({ mode }) => ({
  // Relative asset paths required for CrazyGames / Poki subpath iframe hosting.
  base: './',
  plugins: [portalSdkInjectPlugin(mode)],
  build: {
    outDir: mode === 'poki' || mode === 'crazygames' ? `dist-${mode}` : 'dist',
    assetsDir: 'assets',
  },
}));
