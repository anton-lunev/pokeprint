import { useStore } from '@/shared/store';
import type { MascotMood } from '@/features/mascot/PokemonMascot';
import { usePrinterStatus } from '@/features/printer/usePrinterStatus';
import { batchStore, isPrinting } from '@/features/printing/batch.store';

/** How the mascot feels about the printer and the current batch. */
export function useMascotMood(): MascotMood {
  const { pill, activeJobs, queueError, sendingLabel } = usePrinterStatus();
  const stage = useStore(batchStore, (b) => b.stage);
  if (queueError || pill?.tone === 'error') return 'alert';
  if (sendingLabel || activeJobs > 0 || isPrinting(stage)) return 'printing';
  if (stage === 'fronts-done') return 'flip';
  if (stage === 'complete') return 'done';
  return 'idle';
}
