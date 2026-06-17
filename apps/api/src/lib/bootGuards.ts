/**
 * Boot-time production safety guards (D-08).
 *
 * Exported as a standalone function so it can be unit-tested without
 * forking a process or importing the full app module graph.
 *
 * Call assertNotDevBypassInProduction() as the FIRST statement inside
 * the isMainModule() block in index.ts, before VAPID config, workers,
 * or serve(). Placement after any network/DB calls would allow a misconfigured
 * production container to partially start before the guard fires.
 */

/**
 * Refuses to start the process when NODE_ENV==='production' AND
 * DEV_AUTH_BYPASS==='true'.
 *
 * Rationale (D-07 + D-08): The production Dockerfile bakes NODE_ENV=production,
 * engaging the devBypass.ts hard guard. This boot guard is defense-in-depth — it
 * converts a silent misconfiguration (operator accidentally sets DEV_AUTH_BYPASS=true
 * in the production compose) into an immediate, loud, non-zero-exit failure instead
 * of a silently bypassed auth layer.
 *
 * The function evaluates env vars at call time (when the app starts), not at import
 * time, so the test suite can set env vars before calling it without module-cache tricks.
 */
export function assertNotDevBypassInProduction(): void {
  if (process.env.NODE_ENV === 'production' && process.env.DEV_AUTH_BYPASS === 'true') {
    console.error(
      '[FATAL] DEV_AUTH_BYPASS=true is set in a production environment. ' +
        'This configuration is forbidden. Refusing to start.',
    );
    process.exit(1);
  }
}

/**
 * Refuses to start the process when LOCAL_SESSION_SECRET is absent or shorter
 * than 32 characters, UNLESS dev-bypass mode is active.
 *
 * Rationale (D-05 / T-19-03 / Pitfall 10):
 *   LOCAL_SESSION_SECRET signs the local-session JWT cookie. A missing or weak
 *   secret means any issued session cookie can be trivially forged. This boot
 *   guard converts a silent misconfiguration into an immediate loud failure
 *   instead of letting the API start and issue insecure JWTs.
 *
 *   DEV_AUTH_BYPASS=true is exempt: bypass mode never issues local-session cookies
 *   (the OIDC/dev-bypass path handles auth), so the secret is not required there.
 *   This mirrors assertNotDevBypassInProduction's exempt logic.
 *
 * Call immediately after assertNotDevBypassInProduction() in the isMainModule()
 * boot block in index.ts.
 */
export function assertLocalSessionSecretSet(): void {
  // Exempt when dev-bypass is active — bypass mode doesn't issue local-session JWTs
  if (process.env.DEV_AUTH_BYPASS === 'true') return;

  const secret = process.env.LOCAL_SESSION_SECRET;
  if (!secret || secret.length < 32) {
    console.error(
      '[FATAL] LOCAL_SESSION_SECRET is not set or is shorter than 32 characters. ' +
        'This secret signs local-session JWT cookies. Refusing to start. ' +
        'Run: node scripts/generate-secrets.mjs to generate a value.',
    );
    process.exit(1);
  }
}
