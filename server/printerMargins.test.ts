import { describe, expect, it } from 'vitest';
import { parsePpdMargins } from './printerMargins';

const PPD = `*PaperDimension 4x6/4 x 6: "288.0000 432.0000"
*ImageableArea 4x6/4 x 6: "9.6378 14.1732 278.3622 417.8268"
*PaperDimension Letter: "612 792"
*ImageableArea Letter: "18.1417 14.1732 594.1417 777.8268"
*ImageableArea Orphan: "0 0 10 10"`;

describe('parsePpdMargins', () => {
  it('turns imageable areas into no-print margins in mm', () => {
    const m = parsePpdMargins(PPD);
    expect(m['4x6']).toEqual({ left: 3.4, bottom: 5, right: 3.4, top: 5 });
    expect(m.Letter).toEqual({ left: 6.4, bottom: 5, right: 6.3, top: 5 });
    expect(m.Orphan).toBeUndefined();
  });
});
