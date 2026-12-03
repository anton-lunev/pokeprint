import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@/features/theme/theme';
import { SkyBackdrop } from '@/features/theme/SkyBackdrop';
import { Toaster } from '@/components/ui/sonner';
import { TooltipProvider } from '@/components/ui/tooltip';
import App from '@/app/App';
import { desktop } from '@/shared/desktop';
import { listenToDesktopMenu } from '@/app/menu';
import { watchPresence } from '@/shared/presence';
import './index.css';

if (desktop) document.documentElement.classList.add('desktop');
listenToDesktopMenu();
watchPresence();

createRoot(document.getElementById('root')!, {
  // Logged so a crash in the packaged app leaves a trace in the console.
  onUncaughtError: (error, info) => console.error('PokéPrint crashed', error, info.componentStack),
  onCaughtError: (error, info) => console.error('PokéPrint recovered from an error', error, info.componentStack),
}).render(
  <StrictMode>
    <TooltipProvider delay={300}>
      <SkyBackdrop />
      <App />
      <Toaster position="top-center" />
    </TooltipProvider>
  </StrictMode>
);
