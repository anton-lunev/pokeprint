import { PDFDocument } from '@cantoo/pdf-lib';

/** Splits a PDF into one single-page PDF per page, so each sheet can be its own print job. */
export async function splitPdfPages(bytes: Uint8Array): Promise<Uint8Array[]> {
  const source = await PDFDocument.load(bytes);
  const pages: Uint8Array[] = [];
  for (let i = 0; i < source.getPageCount(); i++) {
    const doc = await PDFDocument.create();
    const [page] = await doc.copyPages(source, [i]);
    doc.addPage(page);
    doc.setTitle(source.getTitle() ?? 'PokéPrint');
    doc.setCreator('PokePrint Studio');
    pages.push(await doc.save());
  }
  return pages;
}
