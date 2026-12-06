/**
 * Ambient type shims for local VS Code / Node TypeScript server ONLY.
 * Supabase Edge Functions run natively on Deno (see api/deno.json for runtime config).
 * Kept outside `api/` as a script .d.ts (no top-level export) so it is never deployed.
 */

declare namespace Deno {
  const env: {
    get(key: string): string | undefined;
    toObject(): Record<string, string>;
  };
  function serve(
    handler: (req: Request) => Response | Promise<Response>
  ): { finished: Promise<void>; shutdown(): Promise<void> };
}

declare module 'jsr:@supabase/functions-js/edge-runtime.d.ts' {}

declare module 'npm:@supabase/supabase-js@2.95.0' {
  // deno-lint-ignore no-explicit-any
  export type SupabaseClient = any;
  export function createClient(
    supabaseUrl: string,
    supabaseKey: string,
    // deno-lint-ignore no-explicit-any
    options?: Record<string, any>
  ): SupabaseClient;
}
