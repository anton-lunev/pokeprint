import { useId, type ReactNode } from 'react';
import { cn } from '@/shared/utils';
import { Label } from '@/components/ui/label';

/** A labelled form row; `children` receives the id to put on the control. */
export function Field({
  label,
  hint,
  className,
  children,
}: {
  label: string;
  hint?: string;
  className?: string;
  children: (id: string) => ReactNode;
}) {
  const id = useId();
  return (
    <div className={cn('grid gap-1.5', className)}>
      <Label htmlFor={id} className="text-[12px] text-muted-foreground">
        {label}
      </Label>
      {children(id)}
      {hint && <p className="text-[12px] leading-snug text-muted-foreground">{hint}</p>}
    </div>
  );
}
