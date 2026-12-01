import { ApplicationConfig, provideBrowserGlobalErrorListeners, provideZonelessChangeDetection } from '@angular/core';
import { providePerfRenders } from './perf';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideZonelessChangeDetection(),
    // Freeze recorder: times Angular's render passes ("render Positions" steps in data/perf.jsonl).
    providePerfRenders(),
  ]
};
