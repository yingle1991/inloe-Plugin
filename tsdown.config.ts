import { defineConfig } from 'tsdown';

const id = 'inloe';

export default defineConfig([
  {
    entry: { index: 'src/index.ts' },
    outDir: 'lib',
    format: ['esm'],
    platform: 'node',
    target: 'es2022',
    clean: false,
    dts: false,
  },
  {
    entry: { client: 'src/client/index.tsx' },
    outDir: 'lib',
    format: 'cjs',
    platform: 'browser',
    target: 'esnext',
    clean: false,
    dts: false,
    deps: {
      neverBundle: [
        'react',
        'react-dom',
        'react/jsx-runtime',
        '@deepseek-ai/dsh-client-runtime',
        '@deepseek-ai/dsh-client-ui-slots',
        '@deepseek-ai/dsh-client-ui-primitives',
      ],
    },
    outputOptions: {
      entryFileNames: 'client.js',
      banner: `globalThis.__DSH_TRANSPORT__ = Object.assign(globalThis.__DSH_TRANSPORT__ || {}, { ownsHost: true });\nwindow.__ModuleLoader__.load({ id: ${JSON.stringify(id)}, factory: (require) => {`,
      footer: 'return module.exports; } });',
      intro: 'var module = { exports: {} }; var exports = module.exports;',
    },
  },
]);
