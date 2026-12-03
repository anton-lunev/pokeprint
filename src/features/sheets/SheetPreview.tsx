import { useId } from 'react';
import { XIcon } from 'lucide-react';
import type { CardAsset, PaperMargins, PlacedSlot, PrintSettings, SheetGeometry } from '@/shared/types';
import {
  backSideCardIds,
  cardCornerRadiusMm,
  computeSheetSlots,
  computeImageFitRect,
  cutGuideSegments,
  roundedCornerGuideSegments,
  sheetFooterBaselineMm,
  sheetFooterText,
} from '@/features/sheets/printLayout';
import { getPaperPreset } from '@/features/sheets/presets';
import { crossesNoPrint } from '@/features/sheets/printableArea';
import { FALLBACK_BORDER } from '@/features/printing/imageProcessing';

interface SheetPreviewProps {
  side: 'front' | 'back';
  sheetIndex: number;
  totalSheets: number;
  cardIds: string[];
  settings: PrintSettings;
  cardsById: Record<string, CardAsset>;
  backAsset: CardAsset | null;
  onRemoveCard?: (cardId: string) => void;
  onInspectCard?: (card: CardAsset) => void;
  /** Click targets over the cards. Defaults to on for the front, off for the back. */
  interactive?: boolean;
  /** The printer's no-print strip at each edge; drawn, and cards reaching into it outlined. */
  margins?: PaperMargins;
}

const EMPTY_SLOT = '';
// The paper is white in both themes, so these stay fixed rather than following the UI palette.
const NO_PRINT_TINT = '#64748b';
const CUT_RED = '#ef4444';

/** Hatched strips over the paper edges the printer can't reach. */
function NoPrintZone({
  margins,
  paperWidthMm: w,
  paperHeightMm: h,
}: {
  margins: PaperMargins;
  paperWidthMm: number;
  paperHeightMm: number;
}) {
  // useId output isn't always a valid url(#…) fragment.
  const patternId = `no-print-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const { top, right, bottom, left } = margins;
  const inner = { x: left, y: top, width: Math.max(0, w - left - right), height: Math.max(0, h - top - bottom) };
  // The paper outline with the printable area cut out of it.
  const strips = `M0 0H${w}V${h}H0Z M${inner.x} ${inner.y}v${inner.height}h${inner.width}v${-inner.height}Z`;
  return (
    <g pointerEvents="none">
      <defs>
        <pattern id={patternId} width={1.4} height={1.4} patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <line x1={0} y1={0} x2={0} y2={1.4} stroke={NO_PRINT_TINT} strokeOpacity={0.35} strokeWidth={0.3} />
        </pattern>
      </defs>
      <path d={strips} fillRule="evenodd" fill={NO_PRINT_TINT} fillOpacity={0.06} />
      <path d={strips} fillRule="evenodd" fill={`url(#${patternId})`} />
      <rect
        {...inner}
        fill="none"
        stroke={NO_PRINT_TINT}
        strokeOpacity={0.4}
        strokeWidth={0.15}
        strokeDasharray="0.8 0.6"
      />
    </g>
  );
}

/** One card slot inside the sheet SVG: either a placeholder box or the fitted card graphic. */
function SlotGraphic({
  slot,
  asset,
  side,
  geometry,
  settings,
}: {
  slot: PlacedSlot;
  asset: CardAsset | null | undefined;
  side: 'front' | 'back';
  geometry: SheetGeometry;
  settings: PrintSettings;
}) {
  const isBack = side === 'back';
  const cx = slot.trimRect.x + slot.trimRect.width / 2;
  const cy = slot.trimRect.y + slot.trimRect.height / 2;

  if (!asset) {
    return (
      <g>
        <rect
          {...slot.trimRect}
          rx={2.5}
          fill={isBack ? '#fef2f2' : '#fafafa'}
          stroke={isBack ? '#fca5a5' : '#d4d4d4'}
          strokeWidth={0.35}
          strokeDasharray="2 1.5"
        />
        <text
          x={cx}
          y={cy}
          textAnchor="middle"
          dominantBaseline="middle"
          fontSize={3.6}
          fill={isBack ? '#dc2626' : '#a3a3a3'}
          fontFamily="system-ui, sans-serif"
        >
          {isBack ? 'Missing Back.png' : 'Empty'}
        </text>
      </g>
    );
  }

  const { effCardWidthMm: cardW, effCardHeightMm: cardH } = geometry;
  const bleed = isBack ? geometry.effectiveBackBleedMm : geometry.effectiveFrontBleedMm;
  const pad = settings.imageFitMode === 'contain-pad';
  const { rotated90 } = computeImageFitRect(
    asset.naturalWidth ?? cardW,
    asset.naturalHeight ?? cardH,
    cardW,
    cardH,
    settings.imageFitMode,
    settings.autoRotateLandscape
  );
  const imgW = rotated90 ? cardH : cardW;
  const imgH = rotated90 ? cardW : cardH;

  return (
    <g>
      <g transform={`rotate(${slot.rotationCW} ${cx} ${cy})`}>
        {(isBack || pad || bleed > 0) && (
          <rect
            x={cx - cardW / 2 - bleed}
            y={cy - cardH / 2 - bleed}
            width={cardW + 2 * bleed}
            height={cardH + 2 * bleed}
            fill={asset.borderColor ?? FALLBACK_BORDER}
          />
        )}
        <image
          href={asset.url}
          x={cx - imgW / 2}
          y={cy - imgH / 2}
          width={imgW}
          height={imgH}
          preserveAspectRatio={pad ? 'xMidYMid meet' : 'none'}
          transform={rotated90 ? `rotate(90 ${cx} ${cy})` : undefined}
        />
      </g>

      {!isBack && settings.roundCornerGuides && (
        <g stroke="#595959" strokeWidth={0.106} pointerEvents="none">
          {roundedCornerGuideSegments(slot.trimRect, cardCornerRadiusMm(settings)).map(({ x1, y1, x2, y2 }, i) => (
            <line key={i} x1={x1} y1={y1} x2={x2} y2={y2} />
          ))}
        </g>
      )}
    </g>
  );
}

/** Accessible HTML hit target overlay for inspecting or removing one placed card. */
function SlotOverlay({
  slot,
  asset,
  paperWidthMm,
  paperHeightMm,
  onInspectCard,
  onRemoveCard,
}: {
  slot: PlacedSlot;
  asset: CardAsset;
  paperWidthMm: number;
  paperHeightMm: number;
  onInspectCard?: (card: CardAsset) => void;
  onRemoveCard?: (cardId: string) => void;
}) {
  const style = {
    left: `${(slot.trimRect.x / paperWidthMm) * 100}%`,
    top: `${(slot.trimRect.y / paperHeightMm) * 100}%`,
    width: `${(slot.trimRect.width / paperWidthMm) * 100}%`,
    height: `${(slot.trimRect.height / paperHeightMm) * 100}%`,
  };
  return (
    <div className="group/slot absolute" style={style}>
      {onInspectCard && (
        <button
          type="button"
          onClick={() => onInspectCard(asset)}
          aria-label={`Inspect ${asset.displayName}`}
          title={`${asset.displayName} — click to inspect`}
          className="size-full rounded-[2px] outline-none transition-[box-shadow] hover:ring-2 hover:ring-inset hover:ring-white/90 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-500"
        />
      )}
      {onRemoveCard && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onRemoveCard(slot.cardId);
          }}
          aria-label={`Remove ${asset.displayName} from sheet`}
          title={`Remove ${asset.displayName}`}
          className="absolute top-1 right-1 grid size-5 place-items-center rounded-full bg-zinc-900/85 text-white opacity-0 shadow-sm ring-1 ring-white/85 transition-opacity group-hover/slot:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 [@media(hover:none)]:opacity-100"
        >
          <XIcon className="size-3" />
        </button>
      )}
    </div>
  );
}

/** To-scale preview of one side of one sheet; the viewBox is in millimetres. */
export function SheetPreview({
  side,
  sheetIndex,
  totalSheets,
  cardIds,
  settings,
  cardsById,
  backAsset,
  onRemoveCard,
  onInspectCard,
  interactive: interactiveProp,
  margins,
}: SheetPreviewProps) {
  const isBack = side === 'back';
  const preset = getPaperPreset(settings.paperPresetId);

  const allSlots = Array.from({ length: preset.cols * preset.rows }, (_, i) => cardIds[i] ?? EMPTY_SLOT);
  const { geometry, frontSlots, backSlots } = computeSheetSlots(
    settings,
    isBack ? backSideCardIds(settings, cardIds) : allSlots
  );
  const slots = isBack ? backSlots : frontSlots;
  const bleed = isBack ? geometry.effectiveBackBleedMm : geometry.effectiveFrontBleedMm;
  const cropMarks = settings.cropMarks;
  const showMarks = cropMarks !== 'none' && (!isBack || settings.cropMarksOnBack);
  // By default only the front's cards can be inspected or removed.
  const interactive = (interactiveProp ?? !isBack) && Boolean(onInspectCard || onRemoveCard);
  const occupied = slots.filter((slot) => slot.cardId !== EMPTY_SLOT && (!isBack || backAsset !== null));
  const cutSlots = margins
    ? occupied.filter((slot) => crossesNoPrint(slot.trimRect, margins, geometry.paperWidthMm, geometry.paperHeightMm))
    : [];

  const footerBaseline = sheetFooterBaselineMm(settings, geometry, occupied, margins);
  const guides = showMarks ? cutGuideSegments(occupied, geometry, bleed, cropMarks) : [];

  return (
    <div className="sheet-paper relative overflow-hidden rounded-[6px] bg-white shadow-sm ring-1 ring-black/8 dark:ring-white/15">
      <svg
        viewBox={`0 0 ${geometry.paperWidthMm} ${geometry.paperHeightMm}`}
        className="block w-full"
        role={interactive ? undefined : 'img'}
        aria-hidden={interactive || undefined}
        aria-label={interactive ? undefined : `${side} of sheet ${sheetIndex + 1}`}
      >
        {slots.map((slot) => (
          <SlotGraphic
            key={slot.slotIndex}
            slot={slot}
            asset={isBack ? backAsset : cardsById[slot.cardId]}
            side={side}
            geometry={geometry}
            settings={settings}
          />
        ))}

        <g pointerEvents="none">
          {guides.map(({ dashed, ...line }, index) => (
            <line
              key={index}
              {...line}
              stroke={dashed ? '#8c8c8c' : '#242424'}
              strokeWidth={dashed ? 0.088 : 0.123}
              strokeDasharray={dashed ? '0.706 0.706' : undefined}
            />
          ))}
        </g>
        {footerBaseline !== null && (
          <text
            x={geometry.paperWidthMm / 2}
            y={geometry.paperHeightMm - footerBaseline}
            textAnchor="middle"
            fontSize={2.1}
            fill="#8c8c8c"
            fontFamily="system-ui, sans-serif"
          >
            {sheetFooterText(side, sheetIndex, totalSheets, settings, geometry)}
          </text>
        )}

        {margins && (
          <NoPrintZone margins={margins} paperWidthMm={geometry.paperWidthMm} paperHeightMm={geometry.paperHeightMm} />
        )}
        {cutSlots.map((slot) => (
          <rect
            key={slot.slotIndex}
            {...slot.trimRect}
            fill="none"
            stroke={CUT_RED}
            strokeWidth={0.5}
            pointerEvents="none"
          >
            <title>This card's edge would be cut</title>
          </rect>
        ))}
      </svg>

      {/* Accessible HTML overlays for consistent hit targets on both 4x6 and 9-up Letter/A4 */}
      {interactive &&
        slots.map((slot) => {
          const asset = cardsById[slot.cardId];
          return asset ? (
            <SlotOverlay
              key={slot.slotIndex}
              slot={slot}
              asset={asset}
              paperWidthMm={geometry.paperWidthMm}
              paperHeightMm={geometry.paperHeightMm}
              onInspectCard={onInspectCard}
              onRemoveCard={onRemoveCard}
            />
          ) : null;
        })}
    </div>
  );
}
