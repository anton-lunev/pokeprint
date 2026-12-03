# PokéPrint

A desktop app for printing your own trading cards at home: real-size cards (63 × 88 mm), laid out on
photo paper with the backs lined up for two-sided printing.

![PokéPrint tour: petting and switching the mascot, importing cards, laying out sheets, printer settings, a two-sided print run, the 3D deck with holo films, and themes](docs/demo.webp)

The tour above plays at 1.5× speed. [Watch it at normal speed with full quality (MP4)](docs/demo.mp4).

## What it does

- **Card library.** Drop card images into a folder (or import them), then pick what to print, with
  copies, search, filters and drag-to-reorder. Low-resolution images are flagged before they print
  blurry.
- **Exact-size sheets.** Cards are laid out at their real size on 4" × 6", 5" × 7", Letter or A4
  paper, with a live preview of every sheet, front and back.
- **Two-sided printing.** Print the fronts, flip the stack as shown, then print the backs, lined up
  with the fronts. An alignment test sheet helps you dial in your printer.
- **Live print progress.** Each sheet is shown going through the printer, with a step-by-step guide
  for turning the stack over between the fronts and the backs.
- **Printer settings and status.** Paper type, quality, tray and paper profiles; ink levels and the
  job queue, read straight from macOS's print system.
- **Usage stats.** Sheets and cards printed, printing time, and estimated ink used.
- **3D deck.** Flip through your cards in 3D, tilt them with the cursor, and preview finishes:
  gloss, or the clear holo overlay films (Rainbow, Dot, Star, Gem) you can laminate over a print.
- **Sky look.** Glass panels over a painting, in light and dark mode. Pick a built-in painting, a
  plain gradient, or add your own images; they're kept in your cards folder under `Backdrops/`.
- **A mascot** that keeps you company and reacts to what's happening. Pet it and it smiles; click it
  to switch to another Pokémon.

## Mac app

```bash
npm install
npm run dist:mac                                  # builds release/mac-arm64/PokePrint.app
ditto release/mac-arm64/PokePrint.app /Applications/PokePrint.app
```

The bundle is named `PokePrint` because Electron crashes at launch on macOS when the bundle
name contains "é". The app still shows itself as PokéPrint.

`npm run app` builds and runs it without packaging.

The app keeps its settings in `~/Library/Application Support/PokéPrint/`. The cards folder
defaults to this project's `Cards/` folder and can be changed under File → Choose Cards Folder….

## Browser version

```bash
npm run dev    # http://localhost:5173
```

## How printing works

Jobs go straight to the printer through macOS's print system (`lp`), with these options
always set: paper size, 100% scale, one-sided, paper type and quality. The printer queue panel
reads status, ink levels and jobs through `ipptool` over the cupsd socket.

The printer's own macOS queue window lives in `~/Library/Printers/`. macOS creates it the
first time you open it from System Settings → Printers & Scanners → Printer Queue…; after
that, PokéPrint opens it directly.

## Development

Built with React 19, Vite, Electron, Tailwind CSS v4 and Base UI.

```bash
npm test              # Vitest
npm run lint          # oxlint
npm run format:check  # oxfmt
```

## Disclaimer

An unofficial fan project for printing cards for personal use. Pokémon and all related names are
trademarks of Nintendo, Creatures Inc. and GAME FREAK inc. This project is not affiliated with or
endorsed by them.
