import path from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { cardsApiPlugin } from './server/cardsPlugin';
import { printApiPlugin } from './server/printPlugin';

export default defineConfig({
  plugins: [
    // React Compiler (the Rust port, via oxc-transform-react) memoizes components and hooks automatically.
    react({ compiler: true }),
    tailwindcss(),
    cardsApiPlugin(),
    printApiPlugin(),
  ],
  resolve: {
    alias: { '@': path.resolve(__dirname, 'src') },
  },
});
