import { adminSessionDecision } from "./admin-two-factor-policy.js";
/**
 * Better-Auth catch-all Astro route for EmDash.
 *
 * Mounted by the plugin at `/api/auth/[...all]` (Better-Auth's default
 * `basePath` is `/api/auth`). Handles every Better-Auth endpoint
 * (`/api/auth/sign-in/email`, `/api/auth/sign-up/email`,
 * `/api/auth/callback/:provider`, `/api/auth/get-session`, etc.).
 *
 * Because this path is not under `/_emdash`, EmDash treats it as a public
 * route. On the anonymous public path EmDash attaches only a *partial*
 * `locals.emdash` (no `db`), so instead of reading `locals.emdash.db` we
 * resolve the shared runtime via `withEmDashRuntime()` — the officially
 * supported way to reach `runtime.db` from a request-free/public context. It
 * also installs the correct request-scoped DB in ALS for us.
 *
 * After a successful sign-in or sign-up, we bridge the freshly created
 * Better-Auth session into EmDash's own Astro session by writing
 * `session.set("user", { id })`. EmDash's admin middleware reads that key on
 * subsequent requests, so the same account works for both the public site and
 * `/_emdash/admin` (subject to the user's `role`).
 */

import type { APIRoute, AstroGlobal } from "astro";
import { env } from "cloudflare:workers";
import { getPluginSettings } from "emdash";
import { withEmDashRuntime } from "emdash/middleware";
import { getAuthProviderStorage } from "emdash/api/route-utils";
import { hasVerifiedAuthenticator, isTwoFactorAdministrator } from "./admin-two-factor.js";
import { createBetterAuth } from "./auth.js";
import serverExtensionModule from "emdash-better-auth/server-extension";
import { BETTER_AUTH_STORAGE_CONFIG, PROVIDER_ID } from "./index.js";
import { resolveServerExtension } from "./server-extension.js";
import profileFactory from "emdash-better-auth/organization-profile";
import {
	SETTINGS_PLUGIN_ID,
	SOCIAL_PROVIDERS,
	resolveSettings,
	type AuthEnvFallback,
} from "./settings.js";
import type { BetterAuthStorage } from "./emdash-adapter.js";
import { PLAN_DEFINITIONS } from "./billing-plans.js";

export const prerender = false;

interface PolicySession {
	user: Record<string, unknown> & { id: string; twoFactorEnabled?: boolean };
	session: Record<string, unknown> & { id: string; adminTwoFactorVerified?: boolean };
}


export async function needsAdminTwoFactorEnrollment(Astro: AstroGlobal): Promise<boolean> {
	return withEmDashRuntime(async (runtime) => {
		const { auth, authOptions, storage } = await createAuthForRequest(Astro.request, Astro.site, runtime);
		if (!authOptions.requireAdminTwoFactor) return false;
		const current = await auth.api.getSession({ headers: Astro.request.headers }) as PolicySession | null;
		return !!current && await isTwoFactorAdministrator(runtime.db, current.user) &&
			!(await hasVerifiedAuthenticator(storage, current.user.id));
	});
}

/** Endpoints whose success should establish an EmDash session. */
const SESSION_ESTABLISHING = [
	"/api/auth/sign-in/email",
	// Username sign-in. With the `username` plugin enabled, the Better Auth UI
	// posts the login form to `/sign-in/username` (not `/sign-in/email`), so
	// this path MUST be here or a username login's session never bridges into
	// EmDash and SSR treats the user as logged out. (The response-cookie
	// fallback below also catches this, but listing it keeps intent explicit.)
	"/api/auth/sign-in/username",
	"/api/auth/sign-up/email",
	"/api/auth/callback/",
	// Two-factor challenge completion. For a 2FA-enabled user, `sign-in/email`
	// returns a CHALLENGE (no session yet) — the real session is only created
	// when the second factor is verified here. Without these, a 2FA user's
	// Better Auth session is valid but the EmDash session never gets bridged,
	// so the site's SSR (header, login-gated pages like /account) still sees
	// them as logged out. `verify-totp` / `verify-backup-code` cover TOTP; the
	// prefix-less exact paths mirror how the sign-in entries are matched.
	"/api/auth/two-factor/verify-totp",
	"/api/auth/two-factor/verify-otp",
	"/api/auth/two-factor/verify-backup-code",
	// Passkey sign-in: the session is created when the WebAuthn authentication
	// assertion is verified here (not at generate-options). Without this, a
	// passkey login's Better Auth session is valid but the EmDash session never
	// bridges, so SSR still sees the user as logged out.
	"/api/auth/passkey/verify-authentication",
	// Magic-link verify + email-OTP sign-in + anonymous sign-in: each creates
	// the session on success and must bridge into EmDash. The response-cookie
	// check below also catches these, but listing them keeps intent explicit.
	"/api/auth/magic-link/verify",
	"/api/auth/sign-in/email-otp",
	"/api/auth/sign-in/anonymous",
	// Multi-session: switching the active account sets a NEW session-token
	// cookie, so the EmDash session must re-bridge to the switched-to user —
	// otherwise SSR keeps showing the previous account. The cookie check below
	// is what actually catches it; this entry documents the dependency.
	"/api/auth/multi-session/set-active",
	// NOTE: the Stripe webhook (`/api/auth/stripe/webhook`) is deliberately NOT
	// listed — it's a server-to-server POST from Stripe with no user session and
	// its own signature verification (handled inside the stripe plugin). It must
	// pass straight through to the Better Auth handler without session bridging.
	// Being a public `/api/auth/*` path, it also isn't subject to EmDash's admin
	// CSRF header check. Don't add it here.
];

/**
 * Normalize a configured base URL: trim whitespace and any trailing slash so
 * Better Auth builds `${baseURL}/verify-email?...` cleanly (no `//`).
 */
function normalizeOrigin(value: string | undefined): string | undefined {
	if (!value) return undefined;
	const trimmed = value.trim().replace(/\/+$/, "");
	if (!trimmed) return undefined;
	try {
		// Accept a full URL or a bare origin; return just the origin.
		return new URL(trimmed).origin;
	} catch {
		return undefined;
	}
}

/**
 * Resolve the canonical public origin for the site, in priority order:
 *
 *   1. `BETTER_AUTH_URL` / `BETTER_AUTH_BASE_URL` env var — an explicit
 *      override the operator sets. Highest priority; the escape hatch for
 *      multi-domain deployments (custom domain + *.workers.dev, proxies, etc.).
 *   2. Astro's `site` config (`context.site`) — reused automatically if the
 *      adopting site already set `site:` in astro.config.mjs (common for
 *      canonical URLs / sitemaps). Zero extra config for those sites.
 *   3. The request origin — zero-config fallback that "just works" for a
 *      single-domain site.
 *
 * This is what makes the plugin portable: a new blog can adopt it with no
 * config at all (tier 3), reuse its existing `site:` (tier 2), or set one env
 * var for anything multi-domain (tier 1).
 *
 * IMPORTANT: absolute URLs are unavoidable for the links Better Auth emails
 * (a verification link opened days later from a mail client has no "current
 * origin"), so we always resolve to an absolute origin here. Only the *source*
 * of that origin degrades gracefully. Client-side calls remain origin-relative
 * (see client.ts) and need none of this.
 */
export function resolveAuthBaseURL(request: Request, siteFromConfig: URL | undefined): string {
	const workerEnv = env as Record<string, string | undefined>;
	const requestOrigin = new URL(request.url).origin;

	const configured =
		normalizeOrigin(workerEnv.BETTER_AUTH_URL) ??
		normalizeOrigin(workerEnv.BETTER_AUTH_BASE_URL) ??
		normalizeOrigin(siteFromConfig?.href);

	return configured ?? requestOrigin;
}

function readEnvConfig(request: Request, siteFromConfig: URL | undefined) {
	const workerEnv = env as Record<string, string | undefined>;
	const secret = workerEnv.BETTER_AUTH_SECRET ?? "insecure-dev-secret-change-me";

	// Per-provider OAuth credentials from env, data-driven from SOCIAL_PROVIDERS
	// (e.g. GOOGLE_CLIENT_ID/SECRET, GITHUB_CLIENT_ID/SECRET). Passed to
	// resolveSettings as the env fallback; saved admin settings win per field.
	const social: AuthEnvFallback["social"] = {};
	for (const provider of SOCIAL_PROVIDERS) {
		social[provider.id] = {
			clientId: workerEnv[`${provider.envPrefix}_CLIENT_ID`],
			clientSecret: workerEnv[`${provider.envPrefix}_CLIENT_SECRET`],
		};
	}

	// The origin this request actually arrived on (canonical domain, the
	// *.workers.dev URL, or localhost in dev).
	const requestOrigin = new URL(request.url).origin;

	// Canonical origin used for ALL generated links (verification/reset emails,
	// OAuth callbacks, post-auth redirects), independent of the request host.
	const baseURL = resolveAuthBaseURL(request, siteFromConfig);

	// Trust both the canonical origin and the origin the request came in on, so
	// requests made via the *.workers.dev URL (or localhost) aren't rejected as
	// untrusted during CSRF / redirect validation. De-duplicated.
	const trustedOrigins = Array.from(new Set([baseURL, requestOrigin]));

	// Stripe env fallbacks (saved admin settings win over these, like social).
	const stripeSecretKey = workerEnv.STRIPE_SECRET_KEY;
	const stripeWebhookSecret = workerEnv.STRIPE_WEBHOOK_SECRET;

	// Turnstile env fallbacks (saved admin settings win over these).
	const turnstileSiteKey = workerEnv.TURNSTILE_SITE_KEY;
	const turnstileSecretKey = workerEnv.TURNSTILE_SECRET;

	return {
		baseURL,
		secret,
		social,
		trustedOrigins,
		stripeSecretKey,
		stripeWebhookSecret,
		turnstileSiteKey,
		turnstileSecretKey,
	};
}

/**
 * Resolve each plan's Stripe price ids from env, keyed by plan id. Price ids
 * are operator config (per Stripe account, differ test/live), so they live in
 * env vars rather than code: `STRIPE_PRICE_<PLAN>_MONTH` / `_YEAR` (plan id
 * upper-cased), e.g. `STRIPE_PRICE_PRO_MONTH`. A plan with no month id is
 * simply absent, which drops it from the usable plan list downstream.
 */
function readPlanPriceIds(): Record<string, { month: string; year?: string } | undefined> {
	const workerEnv = env as Record<string, string | undefined>;
	const out: Record<string, { month: string; year?: string } | undefined> = {};
	for (const def of PLAN_DEFINITIONS) {
		const key = def.id.toUpperCase();
		const month = workerEnv[`STRIPE_PRICE_${key}_MONTH`];
		const year = workerEnv[`STRIPE_PRICE_${key}_YEAR`];
		if (month) out[def.id] = year ? { month, year } : { month };
	}
	return out;
}

/**
 * Parse GENERIC_OAUTH_CONFIG (a JSON array of provider configs) from env.
 * Operator config supplied as one env var so extra OIDC/OAuth providers can be
 * added without code. Malformed JSON or a non-array degrades to an empty list
 * (the plugin then stays inert) rather than throwing. Mirrors the same reader
 * in providers.ts (same env name) so the auth route and the button list agree.
 */
function readGenericOAuthConfig(): import("./settings.js").GenericOAuthProviderConfig[] {
	const raw = (env as Record<string, string | undefined>).GENERIC_OAUTH_CONFIG;
	if (!raw) return [];
	try {
		const parsed = JSON.parse(raw);
		return Array.isArray(parsed) ? parsed : [];
	} catch {
		return [];
	}
}

/** Endpoints whose success should tear down the EmDash session. */
const SESSION_CLEARING = ["/api/auth/sign-out"];

/** The EmDash runtime handed to `withEmDashRuntime` callbacks. */
type Runtime = Parameters<Parameters<typeof withEmDashRuntime>[0]>[0];

/**
 * Build the per-request Better Auth instance (env + saved admin settings
 * merged into options). Shared by the `/api/auth/*` handler below and by
 * {@link requireUser} so both always see identical config.
 */
export async function createAuthForRequest(request: Request, site: URL | undefined, runtime: Runtime) {
	const storage = getAuthProviderStorage(
		runtime.db,
		PROVIDER_ID,
		BETTER_AUTH_STORAGE_CONFIG,
	) as unknown as BetterAuthStorage;

	// Env-derived base config (secret, Google, trusted origins, and the
	// request/site-resolved origin).
	const envConfig = readEnvConfig(request, site);

	// Layer admin-configured settings on top of env values. Saved
	// settings win; env is the fallback; built-in defaults fill the rest.
	// Read failures (e.g. before the settings table exists) degrade to
	// env-only rather than breaking auth.
	let saved: Record<string, unknown> = {};
	try {
		saved = await getPluginSettings(SETTINGS_PLUGIN_ID);
	} catch (err) {
		console.warn(
			"[better-auth] Could not read admin settings; using env/defaults:",
			err instanceof Error ? err.message : String(err),
		);
	}
	const settings = resolveSettings(saved, {
		secret: envConfig.secret,
		baseUrl: envConfig.baseURL,
		social: envConfig.social,
		stripeSecretKey: envConfig.stripeSecretKey,
		stripeWebhookSecret: envConfig.stripeWebhookSecret,
		turnstileSiteKey: envConfig.turnstileSiteKey,
		turnstileSecretKey: envConfig.turnstileSecretKey,
		genericOAuthConfig: readGenericOAuthConfig(),
	});

	// A saved canonical URL overrides the env/request-resolved origin.
	// Keep the request origin trusted either way so sign-in via a
	// non-canonical host still works.
	const requestOrigin = new URL(request.url).origin;
	const baseURL = settings.baseUrl ?? envConfig.baseURL;
	const trustedOrigins = Array.from(new Set([baseURL, requestOrigin]));

	const serverExtension = await resolveServerExtension(serverExtensionModule, {
		storage,
		db: runtime.db,
		email: runtime.email || null,
		baseURL,
	});
	let organizationPluginConfig: Record<string, unknown> | undefined;
	if (profileFactory) {
		const profile = await profileFactory({
			storage,
			db: runtime.db,
			email: runtime.email || null,
			baseURL,
		});
		if (profile) {
			organizationPluginConfig = profile.organizationConfig;
		}
	}

	const authOptions = {
		baseURL,
		// Fall back to the env default if somehow unset (keeps auth working
		// in dev before any secret is configured).
		secret: settings.secret ?? envConfig.secret,
		socialProviders: settings.socialProviders,
		trustedOrigins,
		signUpEnabled: settings.signUpEnabled,
		requireEmailVerification: settings.requireEmailVerification,
		sendOnSignIn: settings.sendOnSignIn,
		autoSignInAfterVerification: settings.autoSignInAfterVerification,
		// Two-factor authentication is a feature flag; only enable when
		// the admin has opted in via settings.
		twoFactorEnabled: settings.twoFactorEnabled,
		twoFactorEmailOtpEnabled: settings.twoFactorEmailOtpEnabled,
		requireAdminTwoFactor: settings.twoFactorPolicy === "required-admins",
		usernameEnabled: settings.usernameEnabled,
		// API key + passkey feature flags, same opt-in pattern as 2FA.
		apiKeyEnabled: settings.apiKeyEnabled,
		passkeyEnabled: settings.passkeyEnabled,
		// Admin + organization (multi-tenancy) feature flags, same pattern.
		adminEnabled: settings.adminEnabled,
		orgEnabled: settings.orgEnabled,
		teamsEnabled: settings.teamsEnabled,
		organizationPluginConfig,
		organizationProfileRegistered: Boolean(profileFactory),
		// OIDC / OAuth 2.1 identity provider.
		oidcProviderEnabled: settings.oidcProviderEnabled,
		// Passwordless + session + security + extra-provider feature flags,
		// same opt-in pattern. genericOAuthConfig is operator env config
		// (resolveSettings already filtered to valid entries + gated the
		// flag on a non-empty list).
		magicLinkEnabled: settings.magicLinkEnabled,
		emailOtpEnabled: settings.emailOtpEnabled,
		anonymousEnabled: settings.anonymousEnabled,
		multiSessionEnabled: settings.multiSessionEnabled,
		genericOAuthConfig: settings.genericOAuthEnabled ? settings.genericOAuthConfig : [],
		hibpEnabled: settings.hibpEnabled,
		// Turnstile: resolveSettings only sets the secret when the toggle is on
		// AND both keys resolved, so passing it straight through is safe.
		turnstileSecretKey: settings.turnstileSecretKey,
		deleteAccountEnabled: settings.deleteAccountEnabled,
		// Audit logging + its retention window (both from settings).
		auditLogEnabled: settings.auditLogEnabled,
		auditLogRetentionDays: settings.auditLogRetentionDays,
		maxSessionsPerUser: settings.maxSessionsPerUser,
		// Stripe subscription billing. Enabled only when the flag is on and
		// the keys + at least one plan price id resolve (buildStripePlugins
		// enforces that); price ids come from env, keyed by plan id.
		billingEnabled: settings.billingEnabled,
		stripeSecretKey: settings.stripeSecretKey,
		stripeWebhookSecret: settings.stripeWebhookSecret,
		planPriceIds: readPlanPriceIds(),
		// Email hygiene + terms acceptance (all from settings, off by default).
		emailDedupeEnabled: settings.emailDedupeEnabled,
		blockDisposableEmail: settings.blockDisposableEmail,
		emailAllowlist: settings.emailAllowlist,
		termsRequired: settings.termsRequired,
		termsVersion: settings.termsVersion,
		// Pass the EmDash email pipeline to Better Auth for password reset
		// and email verification emails. This plugin stays provider-agnostic
		// — it depends only on EmDash's runtime.email, never on a specific
		// email provider like emdash-smtp or Resend.
		email: runtime.email || null,
		serverExtensionPlugins: serverExtension.plugins,
		serverExtensionModelRoutes: serverExtension.modelRoutes?.map((route) => ({
			model: route.model,
			collection: String(route.collection),
			indexes: route.indexes,
		})),
	};

	const auth = createBetterAuth(runtime.db, storage, authOptions);
	return { auth, authOptions, storage };
}

const handler: APIRoute = async ({ request, session, site }) => {
	const path = new URL(request.url).pathname;
	const isSessionEstablishing = SESSION_ESTABLISHING.some((p) =>
		p.endsWith("/") ? path.startsWith(p) : path === p,
	);
	const isSessionClearing = SESSION_CLEARING.some((p) =>
		p.endsWith("/") ? path.startsWith(p) : path === p,
	);

	try {
		return await withEmDashRuntime(async (runtime) => {
			const { auth, authOptions, storage } = await createAuthForRequest(request, site, runtime);
			// A remembered device from the optional policy cannot satisfy a required
			// administrator session. The policy uses a fresh authenticator challenge.
			const headers = new Headers(request.headers);
			if (authOptions.requireAdminTwoFactor) {
				const cookie = headers.get("cookie");
				if (cookie) {
					headers.set("cookie", cookie.split(";").filter((entry) =>
						!/^\s*(?:__Secure-)?better-auth\.trust_device=/.test(entry)
					).join(";"));
				}
			}
			const response = await auth.handler(authOptions.requireAdminTwoFactor ? new Request(request, { headers }) : request);

			// A session was just created iff Better Auth set its session-token
			// cookie on this response. This is the path-INDEPENDENT signal: it
			// catches every sign-in / sign-up / verify path (email, username,
			// passkey, social callback, 2FA, and any future one) without having
			// to enumerate them. The `SESSION_ESTABLISHING` allowlist is kept as
			// a belt-and-suspenders hint, but this cookie check is what makes the
			// bridge robust — a new auth path can't silently skip it. The cookie
			// name is `better-auth.session_token`, optionally `__Secure-`-prefixed.
			const setCookie = response.headers.get("set-cookie");
			const responseSetSessionCookie =
				!!setCookie && /better-auth\.session_token=/.test(setCookie);

			if (authOptions.requireAdminTwoFactor && session && response.headers.getSetCookie().some(
				(cookie) => /^(?:__Secure-)?better-auth\.two_factor=[^;]/.test(cookie)
			)) {
				session.destroy();
			}
			let bridged = false;
			// Bridge a successful auth into EmDash's own Astro session.
			const redirectResponse = response.status === 302 || response.status === 303;
			if (session && (isSessionEstablishing || responseSetSessionCookie) &&
				(response.ok || (authOptions.requireAdminTwoFactor && redirectResponse))) {
				try {
					const headers = new Headers(request.headers);
					const returnedCookies = response.headers.getSetCookie();
					const sessionCookie = returnedCookies.reverse().find((cookie) =>
						/^(?:__Secure-)?better-auth\.session_token=/.test(cookie)
					);
					if (sessionCookie) headers.set("cookie", sessionCookie.split(";", 1)[0]);
					const result = await auth.api.getSession({ headers }) as PolicySession | null;
					const userId = result?.user?.id;
					if (result && userId) {
						const required = authOptions.requireAdminTwoFactor &&
							await isTwoFactorAdministrator(runtime.db, result.user);
						const decision = adminSessionDecision(required, required && await hasVerifiedAuthenticator(storage, userId),
							result.session.adminTwoFactorVerified === true, path);
						if (decision === "mark-and-bridge") {
							const context = await auth.$context;
							const updated = await context.adapter.update({
								model: "session",
								where: [{ field: "id", value: result.session.id }],
								update: { adminTwoFactorVerified: true },
							});
							if (!updated) return new Response("Session expired", { status: 401 });
						} else if (decision === "enroll" || decision === "deny") {
							session.destroy();
							const responseHeaders = new Headers(response.headers);
							if (decision === "enroll") {
								responseHeaders.set("x-better-auth-enrollment", "required");
							}
							if (response.status >= 300 && response.status < 400) {
								responseHeaders.set("Location", decision === "enroll" ? "/auth/admin-two-factor" : "/auth/sign-in");
								return new Response(null, { status: 303, headers: responseHeaders });
							}
							return new Response(response.body, { status: response.status, headers: responseHeaders });
						}
						await session.set("user", { id: userId });
						bridged = true;
					}
				} catch (err) {
					console.error("[better-auth] session bridge failed:", err);
				}
			}

			// Better-Auth sign-out clears only its own cookie; tear down EmDash's
			// bridged session too so the user is fully logged out — UNLESS
			// multi-session is on and another account is still signed in on this
			// browser. Multi-session's /sign-out only deletes the ACTIVE session's
			// row; it never promotes a different concurrent session to active, so
			// without this check we'd nuke the EmDash session even though the
			// user is still validly logged into another account (that account's
			// own cookie is untouched by this response). Re-bridge to that
			// account instead of logging out entirely, matching what multi-session
			// is for ("switch accounts", not "always lose your session").
			let rebridgedOnSignOut = false;
			if (session && isSessionClearing && response.ok) {
				if (authOptions.multiSessionEnabled) {
					try {
						// Use the ORIGINAL request's cookies, not the response's — the
						// response only clears the primary session cookie; any other
						// device-session cookies multi-session tracks are untouched on
						// the request that got us here.
						const remaining = await auth.api.listDeviceSessions({
							headers: request.headers,
						});
						const next = (Array.isArray(remaining) ? remaining[0] : undefined) as PolicySession | undefined;
						const nextUserId = next?.user?.id;
						const nextNeedsFactor = next && authOptions.requireAdminTwoFactor &&
							await isTwoFactorAdministrator(runtime.db, next.user) &&
							(!next.user.twoFactorEnabled || next.session.adminTwoFactorVerified !== true);
						if (nextUserId && !nextNeedsFactor) {
							await session.set("user", { id: nextUserId });
							rebridgedOnSignOut = true;
						}
					} catch (err) {
						// Fall through to destroy — never block sign-out on this check.
						console.error("[better-auth] multi-session re-bridge check failed:", err);
					}
				}
				if (!rebridgedOnSignOut) {
					try {
						session.destroy();
					} catch (err) {
						console.error("[better-auth] session destroy failed:", err);
					}
				}
			}

			// Login-state HINT cookie (anti-flash). The real session cookies are
			// HttpOnly, so a cached public page's inline <head> script can't read
			// them to pick the right header before paint — the page renders the
			// anonymous header, then JS swaps it after an async /get-session call,
			// which flashes "Sign up" for a moment on every load. To avoid that we
			// set a NON-HttpOnly, non-sensitive hint cookie (`ba_logged_in=1`)
			// whenever a session is established, and expire it on sign-out. The
			// site's inline script reads this synchronously before paint and shows
			// the correct header immediately; the async get-session call remains
			// the source of truth and corrects a stale hint. The hint carries NO
			// identity or token — just "someone is logged in on this browser" — so
			// exposing it to JS is safe. SameSite=Lax/Secure, 7-day Max-Age to
			// match the session; path=/ so every page sees it.
			// `cleared` wins over `established`: a sign-out response ALSO carries a
			// `better-auth.session_token=` cookie (empty, Max-Age=0, to delete it),
			// which `responseSetSessionCookie` matches — so without excluding the
			// clearing path here, sign-out would wrongly re-set the hint to "1".
			// EXCEPT when multi-session re-bridged to another still-valid account
			// above — the browser is still logged in (just to a different user),
			// so the hint must stay "1", not clear.
			const cleared = session && isSessionClearing && response.ok && !rebridgedOnSignOut;
			const established =
				(rebridgedOnSignOut && session && isSessionClearing && response.ok) ||
				(!cleared && bridged);
			if (established || cleared) {
				const hint = established
					? "ba_logged_in=1; Path=/; Max-Age=604800; Secure; SameSite=Lax"
					: "ba_logged_in=; Path=/; Max-Age=0; Secure; SameSite=Lax";
				// Response headers from the Better Auth handler are immutable, so
				// rebuild the response to append our Set-Cookie without clobbering
				// Better Auth's own (append, never set).
				const headers = new Headers(response.headers);
				headers.append("set-cookie", hint);
				return new Response(response.body, {
					status: response.status,
					statusText: response.statusText,
					headers,
				});
			}

			return response;
		});
	} catch (err) {
		console.error("[better-auth] handler error:", err);
		return new Response(
			JSON.stringify({ error: "Authentication error", message: String(err) }),
			{ status: 500, headers: { "Content-Type": "application/json" } },
		);
	}
};

export const GET = handler;
export const POST = handler;

/** One-shot marker so a failed self-heal can never redirect-loop. */
const REBRIDGE_PARAM = "_rb";

/**
 * Self-heal a desynced session: when Better Auth still has a valid session but
 * EmDash has no user, write the Better Auth user into the EmDash session and
 * return a one-shot redirect to the same URL (middleware then populates
 * `locals.user`). Returns null when there is nothing to heal (already signed in
 * to EmDash, no session store, already retried, or no valid Better Auth session).
 *
 * WHY: EmDash's `locals.user` comes only from its own Astro session cookie
 * (`astro-session`), written by the bridge at sign-in time. That cookie is a
 * browser-SESSION cookie (no Max-Age) so it vanishes on every browser restart,
 * while Better Auth's own cookie lives 7 days. The user is then still signed in
 * (get-session 200, header avatar shown) yet gated pages bounced them to the
 * sign-in form.
 */
export async function rebridgeSession(Astro: AstroGlobal): Promise<Response | null> {
	if (Astro.locals.user || !Astro.session || Astro.url.searchParams.has(REBRIDGE_PARAM)) {
		return null;
	}
	try {
		const userId = await withEmDashRuntime(async (runtime) => {
			const { auth, authOptions } = await createAuthForRequest(Astro.request, Astro.site, runtime);
			const result = await auth.api.getSession({ headers: Astro.request.headers }) as PolicySession | null;
			if (result && authOptions.requireAdminTwoFactor &&
				await isTwoFactorAdministrator(runtime.db, result.user) &&
				(!result.user.twoFactorEnabled ||
					result.session.adminTwoFactorVerified !== true)) return undefined;
			return result?.user.id;
		});
		if (!userId) return null;
		Astro.session.set("user", { id: userId });
		const retry = new URL(Astro.url);
		retry.searchParams.set(REBRIDGE_PARAM, "1");
		return Astro.redirect(retry.pathname + retry.search);
	} catch (err) {
		console.error("[better-auth] re-bridge on page load failed:", err);
		return null;
	}
}

/**
 * The Better Auth user of this request, including extra fields such as `premium`, or
 * null when signed out. Used by content access checks; never throws.
 */
export async function getAuthUser(Astro: Pick<AstroGlobal, "request" | "site">): Promise<Record<string, unknown> | null> {
	const session = await getAuthSession(Astro);
	return session?.user ?? null;
}

/**
 * The Better Auth `{ user, session }` of this request, or null when signed out. The
 * session carries `activeOrganizationId` (organization plugin) for tenant-scoped app
 * code; it is null until the user has an active organization. Never throws.
 */
export async function getAuthSession(
	Astro: Pick<AstroGlobal, "request" | "site">,
): Promise<{ user: Record<string, unknown>; session: Record<string, unknown> } | null> {
	try {
		return await withEmDashRuntime(async (runtime) => {
			const { auth, authOptions } = await createAuthForRequest(Astro.request, Astro.site, runtime);
			const result = await auth.api.getSession({ headers: Astro.request.headers }) as PolicySession | null;
			if (!result?.user || !result.session) return null;
			if (authOptions.requireAdminTwoFactor &&
				await isTwoFactorAdministrator(runtime.db, result.user) &&
				(!result.user.twoFactorEnabled ||
					result.session.adminTwoFactorVerified !== true)) return null;
			return {
				user: result.user as Record<string, unknown>,
				session: result.session as Record<string, unknown>,
			};
		});
	} catch {
		return null;
	}
}
/**
 * Login gate for the plugin's server-rendered pages (/account, /admin,
 * /audit-log, /organization). Returns a redirect `Response` the page must
 * return, or `null` when `Astro.locals.user` is set and the page may render.
 * Tries {@link rebridgeSession} before bouncing to sign-in.
 */
export async function requireUser(Astro: AstroGlobal): Promise<Response | null> {
	if (Astro.locals.user) return null;
	const healed = await rebridgeSession(Astro);
	if (healed) return healed;
	if (await needsAdminTwoFactorEnrollment(Astro)) return Astro.redirect("/auth/admin-two-factor");
	const clean = new URL(Astro.url);
	clean.searchParams.delete(REBRIDGE_PARAM);
	return Astro.redirect(`/auth/sign-in?redirect=${encodeURIComponent(clean.href)}`);
}
