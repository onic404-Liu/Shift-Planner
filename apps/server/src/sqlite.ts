import { createRequire } from 'node:module';
import type { DatabaseSync as DatabaseSyncType } from 'node:sqlite';

/** Loaded through require so bundlers (Vite/Vitest) do not rewrite the experimental `node:sqlite` specifier. */
export const DatabaseSync: typeof DatabaseSyncType = createRequire(import.meta.url)('node:sqlite').DatabaseSync;
export type DatabaseSync = DatabaseSyncType;
