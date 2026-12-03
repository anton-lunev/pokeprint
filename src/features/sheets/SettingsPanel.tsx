import { useId, useState } from 'react';
import { ChevronDownIcon } from 'lucide-react';
import type { CropMarkStyle, FlipEdge, ImageFitMode } from '@/shared/types';
import { useWorkspace } from '@/features/workspace/workspace';
import { settingsStore, updateSettings } from '@/features/workspace/workspace.store';
import { cn } from '@/shared/utils';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Input } from '@/components/ui/input';
import { Field } from '@/shared/components/Field';
import { SelectField } from '@/shared/components/SelectField';
import { Label } from '@/components/ui/label';
import { Separator } from '@/components/ui/separator';
import { Switch } from '@/components/ui/switch';
import { CARD_SIZE_PRESETS, PAPER_PRESETS, getCardSizePreset, getPaperPreset, resetLayoutSettings } from './presets';
import { MAX_GAP_MM } from './printLayout';

/**
 * Allows clearing the field or typing intermediate values like "-" or "-0."
 * before committing a valid finite number.
 */
function NumberField({
  label,
  value,
  step,
  min,
  max,
  className,
  onChange,
}: {
  label: string;
  value: number;
  step: number;
  min?: number;
  max?: number;
  className?: string;
  onChange: (value: number) => void;
}) {
  // What the user is typing; only exists while the field is being edited.
  const [draft, setDraft] = useState<string | null>(null);

  const clamp = (n: number) => {
    let out = n;
    if (min !== undefined) out = Math.max(min, out);
    if (max !== undefined) out = Math.min(max, out);
    return out;
  };

  return (
    <Field label={label} className={className}>
      {(id) => (
        <Input
          id={id}
          type="number"
          inputMode="decimal"
          className="h-8 rounded-lg bg-card text-[13px] tabular-nums"
          value={draft ?? String(value)}
          step={step}
          min={min}
          max={max}
          onFocus={() => setDraft(String(value))}
          onChange={(e) => {
            const raw = e.target.value;
            setDraft(raw);
            if (raw === '') return;
            const parsed = Number(raw);
            if (Number.isFinite(parsed)) onChange(clamp(parsed));
          }}
          onBlur={() => {
            const parsed = Number(draft);
            if (draft !== null && draft.trim() !== '' && Number.isFinite(parsed)) onChange(clamp(parsed));
            setDraft(null);
          }}
        />
      )}
    </Field>
  );
}

function SwitchRow({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="grid gap-1">
      <div className="flex items-center justify-between gap-3">
        <Label htmlFor={id} className="text-[13px] font-normal leading-snug">
          {label}
        </Label>
        <Switch id={id} checked={checked} onCheckedChange={onChange} />
      </div>
      {hint && <p className="text-[12px] leading-snug text-amber-700 dark:text-amber-400">{hint}</p>}
    </div>
  );
}

/** Collapsible alignment, bleed, scale, and print-behaviour options. */
function AdvancedSettings() {
  const { settings, sheets, emptySlots } = useWorkspace();
  const multiSheetPartial = sheets.length > 1 && emptySlots > 0;
  const [advancedOpen, setAdvancedOpen] = useState(false);

  return (
    <Collapsible open={advancedOpen} onOpenChange={setAdvancedOpen}>
      <CollapsibleTrigger
        render={
          <Button variant="outline" size="sm" className="h-8 w-full justify-between rounded-lg bg-card text-[13px]" />
        }
      >
        Alignment and advanced
        <ChevronDownIcon
          className={cn('size-3.5 text-muted-foreground transition-transform', advancedOpen && 'rotate-180')}
        />
      </CollapsibleTrigger>
      <CollapsibleContent className="grid gap-3.5 pt-3.5">
        <SelectField<FlipEdge>
          label="How you turn the sheet for the backs"
          value={settings.flipEdge}
          options={[
            { value: 'long', label: 'Sideways, like a book page' },
            { value: 'short', label: 'End over end, like a notepad' },
          ]}
          onChange={(v) => updateSettings({ flipEdge: v })}
        />
        <div className="grid grid-cols-2 gap-3">
          <NumberField
            label="Back shift X (mm)"
            value={settings.backOffsetXMm}
            step={0.25}
            min={-10}
            max={10}
            onChange={(v) => updateSettings({ backOffsetXMm: v })}
          />
          <NumberField
            label="Back shift Y (mm)"
            value={settings.backOffsetYMm}
            step={0.25}
            min={-10}
            max={10}
            onChange={(v) => updateSettings({ backOffsetYMm: v })}
          />
          <NumberField
            label="Back bleed (mm)"
            value={settings.backBleedMm}
            step={0.5}
            min={0}
            max={5}
            onChange={(v) => updateSettings({ backBleedMm: v })}
          />
          <NumberField
            label="Front bleed (mm)"
            value={settings.frontBleedMm}
            step={0.5}
            min={0}
            max={5}
            onChange={(v) => updateSettings({ frontBleedMm: v })}
          />
          <NumberField
            label="Scale (%)"
            className="col-span-2"
            value={settings.scalePercent}
            step={0.5}
            min={50}
            max={150}
            onChange={(v) => updateSettings({ scalePercent: v })}
          />
        </div>
        <Separator />
        <div className="grid gap-3">
          <SwitchRow
            label="Print backs in empty slots too"
            hint={
              !settings.fillAllBackSlots && multiSheetPartial
                ? 'Keep your printed stack in sheet order when re-feeding—your last sheet is only partly filled.'
                : undefined
            }
            checked={settings.fillAllBackSlots}
            onChange={(v) => updateSettings({ fillAllBackSlots: v })}
          />
          <SwitchRow
            label="Cut marks on the back"
            checked={settings.cropMarksOnBack}
            onChange={(v) => updateSettings({ cropMarksOnBack: v })}
          />
          <SwitchRow
            label="Rounded corner guides"
            checked={settings.roundCornerGuides}
            onChange={(v) => updateSettings({ roundCornerGuides: v })}
          />
          <SwitchRow
            label="Turn sideways images upright"
            checked={settings.autoRotateLandscape}
            onChange={(v) => updateSettings({ autoRotateLandscape: v })}
          />
          <SwitchRow
            label="Sheet label in the margin"
            checked={settings.showSheetFooter}
            onChange={(v) => updateSettings({ showSheetFooter: v })}
          />
        </div>
        <Button
          variant="outline"
          size="sm"
          className="h-8 rounded-lg text-[13px]"
          onClick={() => settingsStore.set(resetLayoutSettings)}
        >
          Reset layout defaults
        </Button>
      </CollapsibleContent>
    </Collapsible>
  );
}

export function SettingsPanel() {
  const { settings } = useWorkspace();

  return (
    <section className="grid gap-3.5">
      <div>
        <h3 className="text-[14px] font-medium">Paper &amp; layout</h3>
        <p className="text-[12px] text-muted-foreground">Real physical card dimensions and sheet spacing.</p>
      </div>

      <SelectField
        label="Paper"
        hint={getPaperPreset(settings.paperPresetId).subtitle}
        value={settings.paperPresetId}
        options={PAPER_PRESETS.map((p) => ({ value: p.id, label: p.name }))}
        onChange={(id) => {
          const preset = getPaperPreset(id);
          updateSettings({
            paperPresetId: preset.id,
            gapMm: preset.defaultGapMm,
            flipEdge: preset.recommendedFlipEdge,
          });
        }}
      />

      <SelectField
        label="Card size"
        hint={getCardSizePreset(settings.cardSizePresetId).subtitle}
        value={settings.cardSizePresetId}
        options={CARD_SIZE_PRESETS.map((c) => ({ value: c.id, label: c.name }))}
        onChange={(id) => {
          const preset = getCardSizePreset(id);
          updateSettings(
            preset.id === 'custom'
              ? { cardSizePresetId: preset.id }
              : {
                  cardSizePresetId: preset.id,
                  cardWidthMm: preset.widthMm,
                  cardHeightMm: preset.heightMm,
                }
          );
        }}
      />

      {settings.cardSizePresetId === 'custom' && (
        <div className="grid grid-cols-2 gap-3">
          <NumberField
            label="Width (mm)"
            value={settings.cardWidthMm}
            step={0.1}
            min={10}
            onChange={(v) => updateSettings({ cardWidthMm: v })}
          />
          <NumberField
            label="Height (mm)"
            value={settings.cardHeightMm}
            step={0.1}
            min={10}
            onChange={(v) => updateSettings({ cardHeightMm: v })}
          />
        </div>
      )}

      <SelectField<ImageFitMode>
        label="Images with odd proportions"
        hint="The whole image is always printed. Nothing is cropped."
        value={settings.imageFitMode}
        options={[
          { value: 'stretch', label: 'Stretch to the exact card size' },
          { value: 'contain-pad', label: 'Keep proportions, pad the edges' },
        ]}
        onChange={(v) => updateSettings({ imageFitMode: v })}
      />

      <div className="grid grid-cols-2 gap-3">
        <NumberField
          label="Gap (mm)"
          value={settings.gapMm}
          step={0.5}
          min={0}
          max={MAX_GAP_MM}
          onChange={(v) => updateSettings({ gapMm: v })}
        />
        <SelectField<CropMarkStyle>
          label="Cut marks"
          value={settings.cropMarks}
          options={[
            { value: 'corners', label: 'Corners' },
            { value: 'full', label: 'Full guides' },
            { value: 'none', label: 'None' },
          ]}
          onChange={(v) => updateSettings({ cropMarks: v })}
        />
      </div>

      <AdvancedSettings />
    </section>
  );
}
