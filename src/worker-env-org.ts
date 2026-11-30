/**
 * Worker env bootstrap for organization feature flags.
 *
 * Lets operators turn on organizations (and optionally teams) from wrangler vars
 * before Better Auth admin settings are saved, or when admin kv is empty on a
 * fresh deploy. Saved admin settings still win when present — same precedence as
 * other {@link resolveSettings} fields (see `settings.ts`).
 */
import { env } from "cloudflare:workers";

import type { AuthEnvFallback } from "./settings.js";

const trueish = (value: string | undefined) => value === "true" || value === "1";

export function organizationEnvFallback(): Pick<AuthEnvFallback, "orgEnabled" | "teamsEnabled"> {
	const workerEnv = env as Record<string, string | undefined>;
	const orgEnabled = trueish(workerEnv.BETTER_AUTH_ORGANIZATIONS);
	const teamsEnabled = trueish(workerEnv.BETTER_AUTH_ORGANIZATION_TEAMS);
	return {
		...(orgEnabled ? { orgEnabled: true } : {}),
		...(teamsEnabled ? { teamsEnabled: true } : {}),
	};
}