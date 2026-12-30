import { defineConfig } from "vitest/config";

// The same "@/" shorthand as tsconfig.json, so tests can load API routes and screens' own files.
export default defineConfig({ resolve: { alias: { "@": import.meta.dirname } } });
