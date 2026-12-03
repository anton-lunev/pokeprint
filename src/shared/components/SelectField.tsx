import { Field } from '@/shared/components/Field';
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

/** A labelled dropdown. Pass `value: undefined` to show `placeholder` instead of a choice. */
export function SelectField<T extends string>({
  label,
  hint,
  value,
  placeholder,
  options,
  onChange,
}: {
  label: string;
  hint?: string;
  value: T | undefined;
  placeholder?: string;
  options: Array<{ value: T; label: string }>;
  onChange: (value: T) => void;
}) {
  return (
    <Field label={label} hint={hint}>
      {(id) => (
        // `items` lets the trigger show the chosen option's label; null (not undefined) keeps it controlled.
        <Select items={options} value={value ?? null} onValueChange={(v) => v !== null && onChange(v)}>
          <SelectTrigger id={id} className="h-8 w-full rounded-lg bg-card text-[13px]">
            <SelectValue placeholder={placeholder} />
          </SelectTrigger>
          <SelectContent>
            {/* SelectGroup insets the list, so the open list lines up exactly over the trigger (as in shadcn). */}
            <SelectGroup>
              {options.map((o) => (
                <SelectItem key={o.value} value={o.value} className="text-[13px]">
                  {o.label}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      )}
    </Field>
  );
}
