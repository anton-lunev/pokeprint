// Bundles the Electron main process and preload into dist-electron/ with Vite.
// Each entry is built on its own so the preload stays a single file (sandboxed preloads can't load chunks).
import fs from 'node:fs';
import path from 'node:path';
import { build } from 'vite';

fs.rmSync('dist-electron', { recursive: true, force: true });

for (const name of ['main', 'preload']) {
  await build({
    configFile: false,
    logLevel: 'warn',
    // A local build defaults to this project's Cards/ folder; a release build (POKEPRINT_RELEASE=1)
    // to ~/Documents/PokéPrint/Cards, chosen at runtime in electron/main.ts.
    define: { __DEFAULT_CARDS_DIR__: JSON.stringify(process.env.POKEPRINT_RELEASE ? '' : path.resolve('Cards')) },
    // Bundle every dependency: the packaged app ships only dist/ and dist-electron/, no node_modules.
    ssr: { target: 'node', noExternal: true },
    build: {
      ssr: `electron/${name}.ts`,
      outDir: 'dist-electron',
      emptyOutDir: false,
      target: 'node24',
      minify: false,
      copyPublicDir: false,
      rolldownOptions: {
        external: ['electron'],
        output: { format: 'cjs', entryFileNames: `${name}.cjs` },
      },
    },
  });
}
console.log('Built dist-electron/main.cjs and preload.cjs');
