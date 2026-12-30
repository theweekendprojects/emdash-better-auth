/**
 * Better-Auth instance factory for EmDash.
 *
 * Wires Better-Auth to the EmDash custom adapter (users table + plugin
 * storage) and maps Better-Auth's `user` model onto EmDash's `users` columns
 * so a Better-Auth account IS an EmDash user.
 */

import { allowsAdminTwoFactorAction } from "./admin-two-factor-policy.js";
import { adminTwoFactor, hasVerifiedAuthenticator, isTwoFactorAdministrator } from "./admin-two-factor.js";
import { betterAuth, type BetterAuthPlugin } from "better-auth";
import { APIError, createAuthMiddleware, getSessionFromCtx } from "better-auth/api";
import { username } from "better-auth/plugins";
import { twoFactor } from "better-auth/plugins";
import type { OTPOptions } from "better-auth/plugins/two-factor";
import { admin } from "better-auth/plugins";
import { organization } from "better-auth/plugins";
import { jwt } from "better-auth/plugins";
import { magicLink } from "better-auth/plugins";
import { emailOTP } from "better-auth/plugins";
import { anonymous } from "better-auth/plugins";
import { multiSession } from "better-auth/plugins";
import { genericOAuth } from "better-auth/plugins";
import { haveIBeenPwned } from "better-auth/plugins";
import { captcha } from "better-auth/plugins";
import { apiKey } from "@better-auth/api-key";
import { passkey } from "@better-auth/passkey";
import { stripe as stripePlugin } from "@better-auth/stripe";
import { oauthProvider } from "@better-auth/oauth-provider";
import { auditLog } from "better-auth-audit-logs";
import { createAuditLogStorage } from "./audit-log-storage.js";
import Stripe from "stripe";
import type { Kysely } from "kysely";
import { emdashAdapter, type BetterAuthStorage } from "./emdash-adapter.js";
import type { AdapterModelRoute } from "./emdash-adapter.js";
import {
	PLAN_DEFINITIONS,
	toStripePlans,
	parsePlanEntitlements,
	mergeEntitlements,
	type PlanPriceIds,
	type PlanEntitlements,
} from "./billing-plans.js";
import { mergeAdditionalData } from "./additional-data.js";
import type { GenericOAuthProviderConfig } from "./settings.js";
import { sessionsToDelete } from "./session-cap.js";
import { isDisposableEmail, normalizeEmail, parseAllowlist } from "./email-hygiene.js";
import { buildOrganizationPluginOptions } from "./organization-options.js";

/**
 * EmDash email pipeline interface, loosely typed to avoid importing emdash internals.
 * Only the methods we use (send, isConfigured) are declared.
 */
export interface EmailPipeline {
	send(message: { to: string; subject: string; text: string; html?: string }, source: string): Promise<void>;
	isConfigured?(): Promise<boolean>;
	isAvailable?(): boolean;
}

/**
 * Error type for when a plugin hook blocks an action (used by sendResetPassword).
 * Not imported directly to avoid coupling to emdash internals.
 */
interface EmailNotConfiguredError extends Error {
	name: "EmailNotConfiguredError";
}

/**
 * EmDash's default role levels. New self-service sign-ups get SUBSCRIBER —
 * the lowest level — so hitting /signup never grants CMS admin access. A
 * user can be promoted to a higher role later via the EmDash admin UI, at
 * which point they can also sign in to /_emdash/admin (same users table).
 */
export const ROLE_SUBSCRIBER = 10;

/**
 * OAuth social providers this plugin wires up. Better Auth supports many more
 * (Apple, Discord, Microsoft, GitLab, X, Facebook, …); to add one, extend this
 * union, the `SOCIAL_PROVIDERS` list in settings.ts, and the mapping in
 * `createBetterAuth` below.
 */
export type SocialProviderId =
	| "google"
	| "github"
	| "facebook"
	| "twitter"
	| "cloudflare";

/**
 * Two-factor authentication methods. Currently only TOTP is supported.
 * Email OTP is a deliberate follow-up.
 */
export type TwoFactorMethod = "totp";

type OrganizationPluginOptions = NonNullable<Parameters<typeof organization>[0]>;


export interface BetterAuthOptions {
	/**
	 * Public origin of the site, e.g. "https://example.workers.dev".
	 * Required by Better-Auth for cookie/redirect URL construction.
	 */
	baseURL: string;
	/**
	 * Secret used to sign tokens/cookies. Should come from an environment
	 * secret (e.g. `env.BETTER_AUTH_SECRET`). A stable per-site value.
	 */
	secret: string;
	/**
	 * OAuth social providers to enable, keyed by Better Auth's provider id
	 * (`google`, `github`). Only include a provider when BOTH its clientId and
	 * clientSecret are present; omit/leave empty to disable social sign-in.
	 * Adding a provider later is just another key here (and a field in the
	 * admin settings) — Better Auth supports many more natively.
	 */
	socialProviders?: Partial<
		Record<SocialProviderId, { clientId: string; clientSecret: string }>
	>;
	/** Extra trusted origins for CSRF/redirect validation. */
	trustedOrigins?: string[];
	/**
	 * Email-verification behavior. Admin-configurable (see settings.ts) and
	 * resolved per-request in route.ts, with these defaults when unset:
	 *   - requireEmailVerification: true  (unverified users can't sign in)
	 *   - sendOnSignIn: true              (re-send link on blocked sign-in)
	 *   - autoSignInAfterVerification: true
	 */
	requireEmailVerification?: boolean;
	/**
	 * Can visitors create accounts? Default true. When false every path that would create a user
	 * (email sign-up, social, magic link, email OTP, anonymous, ...) is refused with 403
	 * SIGN_UP_DISABLED; an administrator adding a user through the admin plugin still works.
	 */
	signUpEnabled?: boolean;
	sendOnSignIn?: boolean;
	autoSignInAfterVerification?: boolean;
	/**
	 * Optional EmDash email pipeline for sending auth emails (password reset,
	 * email verification). When absent, password reset and email verification
	 * are disabled gracefully (users see a friendly message).
	 */
	email?: EmailPipeline | null;
	/**
	 * Whether two-factor authentication (TOTP) is enabled for the site.
	 * Default is false (opt-in per-user). When true, the twoFactor plugin
	 * is registered and users can enroll in TOTP 2FA.
	 */
	twoFactorEnabled?: boolean;
	twoFactorEmailOtpEnabled?: boolean;
	requireAdminTwoFactor?: boolean;
	/**
	 * Whether the username plugin is enabled. Default true (usernames have
	 * always shipped). When false, no public handle / username sign-in: the UI
	 * drops the username field and the client/server stop registering it.
	 */
	usernameEnabled?: boolean;
	/**
	 * Whether the admin plugin is enabled. Default false. When true, the
	 * `admin()` plugin is registered, adding user-management APIs (create user,
	 * ban/unban, impersonate, list/filter users, set string role). The admin
	 * `role`/ban fields are stored in the EmDash users.data JSON blob by the
	 * adapter — they do NOT touch EmDash's numeric `users.role` RBAC column.
	 */
	adminEnabled?: boolean;
	/**
	 * Whether the API key plugin is enabled. Default false. When true, the
	 * `apiKey()` plugin is registered, adding create/list/verify/revoke API-key
	 * endpoints and an account "API Keys" card. Keys are stored (hashed) in the
	 * `apikey` plugin-storage collection via the adapter — no site table, no
	 * migration.
	 */
	apiKeyEnabled?: boolean;
	/**
	 * Whether the passkey (WebAuthn) plugin is enabled. Default false. When
	 * true, the `passkey()` plugin is registered, adding passwordless
	 * registration/sign-in and a "Passkeys" account card. Credentials persist to
	 * the `passkey` plugin-storage collection via the adapter — no migration.
	 */
	passkeyEnabled?: boolean;
	/**
	 * Whether the organization plugin (multi-tenancy) is enabled. Default false.
	 * When true, `organization()` is registered, adding organizations, members,
	 * invitations, and (optionally) teams. All of it persists to plugin storage
	 * via the adapter — no site tables, no migration.
	 */
	orgEnabled?: boolean;
	/**
	 * Whether organization teams are enabled. Only meaningful when
	 * `orgEnabled` is true. Default false. Adds team / teamMember collections
	 * and the active-team session field.
	 */
	teamsEnabled?: boolean;
	/** Extra Better Auth server plugins loaded from the runtime extension module. */
	serverExtensionPlugins?: readonly BetterAuthPlugin[];
	/** Extra model→storage routes for those plugins (see server-extension.ts). */
	serverExtensionModelRoutes?: readonly AdapterModelRoute[];
	/**
	 * Extra options merged into Better Auth's `organization()` plugin when
	 * `orgEnabled` (custom roles, hooks, team defaults). Usually supplied by
	 * the organization profile module registered with `betterAuthOrganizationProfile()`.
	 */
	organizationPluginConfig?: Record<string, unknown>;
	/** Whether an organization profile is configured for this site. */
	organizationProfileRegistered?: boolean;
	/**
	 * Whether the OIDC / OAuth 2.1 provider is enabled. Default false. When
	 * true, the `jwt()` and `oauthProvider()` plugins are registered, turning
	 * this site into an OpenID Connect identity provider: other applications can
	 * authenticate users through it (authorization-code + PKCE flow), fetch
	 * UserInfo, and manage their own OAuth clients. The authorization-server
	 * metadata is served at `/api/auth/.well-known/openid-configuration` and the
	 * endpoints under `/api/auth/oauth2/*`. All client / token / consent records
	 * persist to plugin storage via the adapter — no migration. The redirect
	 * screens (login / consent / sign-up) reuse the plugin's own auth pages.
	 */
	oidcProviderEnabled?: boolean;
	/**
	 * Whether magic-link (passwordless email link) sign-in is enabled. Default
	 * false. When true, the `magicLink()` plugin is registered: a user enters
	 * their email, receives a sign-in link via the EmDash email pipeline, and is
	 * authenticated on click. Links are single-use. No migration (uses the
	 * `verification` storage collection).
	 */
	magicLinkEnabled?: boolean;
	/**
	 * Whether email-OTP (passwordless emailed code) is enabled. Default false.
	 * When true, the `emailOTP()` plugin is registered, adding code-based
	 * sign-in, email verification, and password reset. Codes are sent via the
	 * EmDash email pipeline. No migration (uses the `verification` collection).
	 */
	emailOtpEnabled?: boolean;
	/**
	 * Whether anonymous (guest) sessions are enabled. Default false. When true,
	 * the `anonymous()` plugin is registered: `signIn.anonymous()` creates a
	 * throwaway guest user that can later be linked to a real account. The
	 * `isAnonymous` user field rides users.data JSON (no migration). Anonymous
	 * users are created WITHOUT a username (the create hook skips the username
	 * requirement for them).
	 */
	anonymousEnabled?: boolean;
	/**
	 * Whether multi-session (multiple concurrent accounts per browser) is
	 * enabled. Default false. When true, the `multiSession()` plugin is
	 * registered, letting a browser hold several signed-in accounts and switch
	 * the active one. Sessions live in the existing `session` collection (no
	 * migration). The EmDash session bridge re-runs on `set-active` (see
	 * route.ts) so the Astro session follows the switch.
	 */
	multiSessionEnabled?: boolean;
	/**
	 * Extra Generic OAuth / OIDC providers to register (beyond the built-in
	 * social list). Each becomes a first-class social provider usable through
	 * the normal sign-in flow and callback at `/api/auth/callback/<providerId>`.
	 * Empty/omitted → the `genericOAuth()` plugin is not registered. Operator
	 * config, supplied from the GENERIC_OAUTH_CONFIG env var (see route.ts).
	 */
	genericOAuthConfig?: GenericOAuthProviderConfig[];
	/**
	 * Whether the Have I Been Pwned password check is enabled. Default false.
	 * When true, the `haveIBeenPwned()` plugin is registered: sign-up and
	 * password-change reject passwords found in known breaches (only the first 5
	 * chars of the SHA-1 hash are sent to the HIBP range API; the password never
	 * leaves the Worker). No storage, no UI.
	 */
	hibpEnabled?: boolean;
	/**
	 * Cloudflare Turnstile secret key. When set, the `captcha` plugin verifies a
	 * Turnstile token on sign-up, email sign-in and password-reset requests
	 * (`/sign-up/email`, `/sign-in/email`, `/request-password-reset`). The
	 * browser must send the token in the `x-captcha-response` header — the auth
	 * UI does this when `turnstileSiteKey` is set (see client.ts / AuthView).
	 * Unset = no captcha (unchanged behaviour). The free Turnstile keys come from
	 * the Cloudflare dashboard; keep the secret as a Worker secret, not in the DB.
	 */
	turnstileSecretKey?: string;
	/** Users may delete their own account (refused while they own an organization). */
	deleteAccountEnabled?: boolean;
	/**
	 * Whether audit logging is enabled. Default false. When true, the
	 * `better-auth-audit-logs` plugin is registered to capture auth events
	 * (sign-in/up, password/email change, 2FA, admin ban/impersonate, …) with
	 * IP + user-agent + inferred severity. Writes are **non-blocking** (never
	 * delay an auth response), PII is **hash-redacted**, and all entries persist
	 * to the `auditLogs` plugin-storage collection via a custom storage backend
	 * — no migration. Retention is governed by {@link auditLogRetentionDays}.
	 */
	auditLogEnabled?: boolean;
	/**
	 * Audit-log retention in days. Entries older than this are deleted as auth
	 * traffic flows (throttled background sweep, never blocks a request). `0`
	 * disables the sweep (keep forever). Only meaningful when
	 * `auditLogEnabled`. Default 365.
	 */
	auditLogRetentionDays?: number;
	/** Keep only this many newest sessions per user; 0 or unset = keep all. */
	maxSessionsPerUser?: number;
	/**
	 * Whether Stripe subscription billing is enabled. Default false. The
	 * `stripe()` plugin is only registered when this is true AND a secret key is
	 * present AND at least one plan resolves a monthly price id — otherwise it's
	 * a no-op (no billing endpoints, no customer creation).
	 */
	billingEnabled?: boolean;
	/** Stripe secret key (`sk_...`). Required for billing. */
	stripeSecretKey?: string;
	/** Stripe webhook signing secret (`whsec_...`). Required for billing. */
	stripeWebhookSecret?: string;
	/**
	 * Per-plan Stripe price ids, keyed by plan id (see PLAN_DEFINITIONS), e.g.
	 * `{ pro: { month: "price_...", year: "price_..." } }`. These are operator
	 * config (per Stripe account, differ test/live), so they're injected at
	 * runtime rather than hardcoded. A plan with no monthly price id is skipped.
	 */
	planPriceIds?: Record<string, PlanPriceIds | undefined>;
	/**
	 * Collapse Gmail/Googlemail dot and `+tag` aliases (and a few other
	 * providers' `+tag`) to one canonical account per person. Default false.
	 * When true, a new signup whose normalized email key matches an existing
	 * user is refused — the UI/API gets a clear "already registered" error.
	 */
	emailDedupeEnabled?: boolean;
	/**
	 * Reject signups from known disposable / throwaway email domains. Default
	 * false. The {@link emailAllowlist} overrides it per-domain (for privacy
	 * relays the operator trusts).
	 */
	blockDisposableEmail?: boolean;
	/** Operator allowlist (comma/newline domains) overriding the disposable block. */
	emailAllowlist?: string;
	/**
	 * Require a terms-of-service / privacy acceptance checkbox at signup.
	 * Default false. When true, a password signup without `termsAccepted` true
	 * is refused, and acceptance proof (`termsAcceptedAt` + `termsVersion`) is
	 * stored on the user. Passwordless/anonymous creates are exempt.
	 */
	termsRequired?: boolean;
	/** Version string stored with each terms acceptance (e.g. "2026-01-01"). */
	termsVersion?: string;
}

/**
 * Create a Better-Auth instance bound to the current request's EmDash
 * database and plugin storage.
 *
 * @param db      EmDash Kysely instance (from `locals.emdash.db`).
 * @param storage Plugin storage collections (from `getAuthProviderStorage`).
 * @param options Per-site configuration (baseURL, secret, optional Google, email pipeline).
 */
/**
 * Build the Stripe plugin array for the current request, or `[]` when billing
 * is off / unconfigured. Separated out so `createBetterAuth` stays readable and
 * the "when do we actually enable billing" rule lives in one place.
 *
 * Enabled only when: the flag is on AND a secret key + webhook secret are set
 * AND at least one plan resolves a monthly price id. Any missing piece → `[]`
 * (no billing endpoints), so a half-configured site degrades cleanly instead
 * of throwing at request time.
 *
 * The Stripe client uses the FETCH http client: workerd has no Node `http`
 * module, so the SDK's default (Node) client would throw on Cloudflare. This is
 * the one Workers-specific line and must not be removed.
 */
function buildStripePlugins(
	options: BetterAuthOptions,
	db: Kysely<{ users: Record<string, unknown> }>,
): ReturnType<typeof stripePlugin>[] {
	if (!options.billingEnabled) return [];
	if (!options.stripeSecretKey || !options.stripeWebhookSecret) return [];

	const plans = toStripePlans(PLAN_DEFINITIONS, options.planPriceIds ?? {});
	if (plans.length === 0) return [];

	const stripeClient = new Stripe(options.stripeSecretKey, {
		// Workers runtime: use fetch, not Node http.
		httpClient: Stripe.createFetchHttpClient(),
	});

	return [
		stripePlugin({
			stripeClient,
			stripeWebhookSecret: options.stripeWebhookSecret,
			// A Stripe customer is created on sign-up and linked via the user's
			// stripeCustomerId (stored in users.data JSON by the adapter).
			createCustomerOnSignUp: true,
			subscription: {
				enabled: true,
				plans,
				// Metadata-driven entitlements. The plugin hands us the raw Stripe
				// subscription on every lifecycle change; we parse the entitlement
				// keys from the PRICE metadata (per-plan) and the SUBSCRIPTION
				// metadata (per-customer override), merge sub over price, and stash
				// the result on the user's `data.planEntitlements`. A host (e.g.
				// emdash-multisite) then reads that at request time with no Stripe
				// call. See emdash-plan/product/better-auth-stripe-features.md.
				//
				// We deliberately do NOT reinvent subscription tracking — the plugin
				// owns the `subscription` row, status, trial, portal and the Better
				// Auth UI billing tab. This hook is the one thin bridge from Stripe
				// metadata to our per-user entitlement cache.
				onSubscriptionComplete: async ({ stripeSubscription, subscription }) => {
					await writeUserEntitlements(db, subscription.referenceId, entitlementsOf(stripeSubscription));
				},
				// Subscriptions created outside checkout (e.g. an Enterprise sub you
				// make by hand in the Stripe dashboard) — same stash path.
				onSubscriptionCreated: async ({ stripeSubscription, subscription }) => {
					await writeUserEntitlements(db, subscription.referenceId, entitlementsOf(stripeSubscription));
				},
				onSubscriptionUpdate: async ({ stripeSubscription, subscription }) => {
					await writeUserEntitlements(db, subscription.referenceId, entitlementsOf(stripeSubscription));
				},
				// On cancel/delete, clear the entitlements so the user falls back to
				// the free baseline. (Respecting cancel-at-period-end is the host's
				// job via the subscription row's periodEnd; here we only clear once
				// the subscription is actually gone.)
				onSubscriptionCancel: async ({ subscription }) => {
					await writeUserEntitlements(db, subscription.referenceId, null);
				},
				onSubscriptionDeleted: async ({ subscription }) => {
					await writeUserEntitlements(db, subscription.referenceId, null);
				},
			},
		}),
	];
}

/**
 * Entitlements for a raw Stripe subscription: price metadata (per-plan) merged
 * under subscription metadata (per-customer override wins). Pure — the parsing
 * and merge come from billing-plans.ts; this only pulls the two metadata records
 * off the Stripe object. The price lives on the first subscription item.
 */
function entitlementsOf(sub: Stripe.Subscription): PlanEntitlements {
	const priceMeta = (sub.items?.data?.[0]?.price?.metadata ?? undefined) as
		| Record<string, unknown>
		| undefined;
	const subMeta = (sub.metadata ?? undefined) as Record<string, unknown> | undefined;
	return mergeEntitlements(parsePlanEntitlements(priceMeta), parsePlanEntitlements(subMeta));
}

/**
 * Write (or clear, with `null`) a user's resolved `planEntitlements` into the
 * users.data JSON blob, keyed by the subscription's referenceId (the user id by
 * default). Uses {@link mergeAdditionalData} so no other data-blob field is
 * touched. Never throws into the webhook — a failed stash is logged; the plugin
 * has already recorded the subscription, and a later update re-stamps it.
 */
async function writeUserEntitlements(
	db: Kysely<{ users: Record<string, unknown> }>,
	userId: string,
	entitlements: PlanEntitlements | null,
): Promise<void> {
	try {
		// biome-ignore lint/suspicious/noExplicitAny: cross-adapter Kysely row shape.
		const anyDb = db as any;
		const row = await anyDb
			.selectFrom("users")
			.select(["data"])
			.where("id", "=", userId)
			.executeTakeFirst();
		const current = (row?.data ?? null) as string | null;
		const next = mergeAdditionalData(current, {
			planEntitlements: entitlements && Object.keys(entitlements).length > 0 ? entitlements : null,
		});
		await anyDb.updateTable("users").set({ data: next }).where("id", "=", userId).execute();
	} catch (err) {
		console.error(
			`[better-auth] Failed to stash plan entitlements for ${userId}:`,
			err instanceof Error ? err.message : String(err),
		);
	}
}

export function createBetterAuth(
	db: Kysely<{ users: Record<string, unknown> }>,
	storage: BetterAuthStorage,
	options: BetterAuthOptions,
) {
	const emailPipeline = options.email || null;
	const otpOptions: OTPOptions | undefined = options.twoFactorEmailOtpEnabled && emailPipeline
		? {
			storeOTP: "hashed",
			async sendOTP({ user, otp }) {
				if (!user.emailVerified || (options.requireAdminTwoFactor && await isTwoFactorAdministrator(db, user))) return;
				await emailPipeline.send({
					to: user.email,
					subject: "Your two-factor authentication code",
					text: `Your two-factor authentication code is ${otp}. It expires in 3 minutes.`,
				}, "system");
			},
		}
		: undefined;

	// Verification behavior — admin-configurable, defaulting to the mandatory
	// (bot-blocking) posture when unset.
	const requireEmailVerification = options.requireEmailVerification ?? true;
	const signUpEnabled = options.signUpEnabled ?? true;
	const sendOnSignIn = options.sendOnSignIn ?? true;
	const autoSignInAfterVerification = options.autoSignInAfterVerification ?? true;

	// Email hygiene (signup-time): dedupe aliases, block disposable domains,
	// require terms acceptance. All off by default. Parse the operator allowlist
	// once here, not per request.
	const emailDedupeEnabled = options.emailDedupeEnabled ?? false;
	const blockDisposableEmail = options.blockDisposableEmail ?? false;
	const termsRequired = options.termsRequired ?? false;
	const emailAllowlist = parseAllowlist(options.emailAllowlist);

	// Build Better Auth's socialProviders block from whichever providers have
	// both credentials. Keys map 1:1 to Better Auth's native provider ids
	// (`google`, `github`), so this is just a filtered copy. Empty when none
	// are configured, which disables social sign-in entirely.
	const socialProviders: Record<string, { clientId: string; clientSecret: string }> =
		{};
	for (const [id, creds] of Object.entries(options.socialProviders ?? {})) {
		if (creds?.clientId && creds?.clientSecret) {
			socialProviders[id] = {
				clientId: creds.clientId,
				clientSecret: creds.clientSecret,
			};
		}
	}

	// Extract just the host from the baseURL to use as the TOTP issuer.
	// Better Auth uses this to label entries in authenticator apps.
	const issuer = (() => {
		try {
			return new URL(options.baseURL).hostname;
		} catch {
			return "EmDash";
		}
	})();

	// WebAuthn relying-party config for the passkey plugin, derived from the
	// canonical base URL. `rpID` is the registrable domain (hostname, no port) —
	// a passkey is bound to it, so it MUST match the host the user authenticates
	// on; `origin` is the full scheme+host+port with no trailing slash. We pass
	// the hostname as rpID (valid for localhost and real domains alike) and the
	// baseURL's origin as origin, so passkeys work on the same host the rest of
	// auth uses. Only consumed when the passkey plugin is enabled.
	const passkeyRp = (() => {
		try {
			const url = new URL(options.baseURL);
			return { rpID: url.hostname, origin: url.origin, rpName: issuer };
		} catch {
			return { rpID: "localhost", origin: options.baseURL, rpName: issuer };
		}
	})();

	// Set right after construction; read lazily by hooks that need the database context.
	// biome-ignore lint/suspicious/noExplicitAny: the context type is generated per Better Auth build.
	let authRef: { $context: Promise<any> } | undefined;
	const auth = betterAuth({
		baseURL: options.baseURL,
		secret: options.secret,
		trustedOrigins: options.trustedOrigins,
		// The app name is used as the TOTP issuer when the plugin doesn't
		// specify its own. We also set it for general app identification.
		appName: issuer,
		// Our adapter routes user -> users table, others -> plugin storage.
		database: emdashAdapter(db as unknown as Kysely<{ users: never }>, storage, options.serverExtensionModelRoutes),
		// Username is always required (no toggle): a mix of users with and
		// without a handle would make bylines/comments/public identity
		// inconsistent. The Better Auth `username` plugin makes the field
		// OPTIONAL (schema `required: false`) and only validates a username when
		// one is supplied, so we enforce presence ourselves in a create hook
		// that runs before the user row is written. `displayUsername` is NOT
		// required — the plugin derives it from `username` when omitted.
		databaseHooks: {
			session: {
				create: {
					before: async (session, ctx) => {
						if (!options.twoFactorEnabled ||
							(ctx?.path !== "/sign-in/email-otp" && ctx?.path !== "/magic-link/verify")) return;
						const user = await ctx.context.internalAdapter.findUserById(session.userId) as
							| { id: string; role?: unknown; twoFactorEnabled?: boolean }
							| null;
						if (user?.twoFactorEnabled && !(await hasVerifiedAuthenticator(storage, user.id)) &&
							!(options.requireAdminTwoFactor && await isTwoFactorAdministrator(db, user))) {
							throw new APIError("FORBIDDEN", {
								code: "PASSWORD_REQUIRED_FOR_EMAIL_SECOND_FACTOR",
								message: "Sign in with your password to use email as your second factor.",
							});
						}
					},
					// Keep the newest `maxSessionsPerUser` sessions per user (setting; 0 = off). Better Auth lists at most 100
					// sessions in no useful order, so an account with more never saw its newest ones, and
					// old sessions are an attack surface nobody reviews.
					after: async (session: { userId: string }, ctx?: unknown) => {
						// biome-ignore lint/suspicious/noExplicitAny: the hook context is typed per Better Auth build.
						const c = (ctx as any)?.context;
						const max = options.maxSessionsPerUser ?? 0;
						if (max <= 0 || !c?.adapter || !(session as unknown as { token?: string }).token) return;
						const rows: Array<{ token: string; createdAt: string | Date }> = await c.adapter.findMany({
							model: "session",
							where: [{ field: "userId", value: session.userId }],
							limit: 1000,
						});
						// Sorted here, not by the adapter, and the session just created is never a candidate.
						for (const token of sessionsToDelete(rows, (session as unknown as { token: string }).token, max)) {
							await c.internalAdapter.deleteSession(token);
						}
					},
				},
			},
			user: {
				create: {
					before: async (
						user: Record<string, unknown>,
						// biome-ignore lint/suspicious/noExplicitAny: hook ctx shape is per Better Auth build; we read `path`/`context.adapter`.
						ctx?: any,
					) => {
						// Sign-up switch. One hook on user creation covers every way an account can
						// appear, so no auth path has to be listed (and a new one is covered too).
						// Adding a user as an administrator (admin plugin) is deliberate and stays allowed.
						const isAdminCreate = (ctx?.path ?? "").startsWith("/admin/");
						if (!signUpEnabled && !isAdminCreate) {
							throw new APIError("FORBIDDEN", { code: "SIGN_UP_DISABLED", message: "Sign-up is disabled on this site." });
						}
						// Username enforcement. For the email+password sign-up path
						// (and username sign-up) the Better Auth UI collects a
						// required username, and we enforce its presence here so the
						// server can't be bypassed by a direct API call.
						//
						// BUT several passwordless paths create a user with NO
						// username and must NOT be rejected:
						//   - anonymous(): guest users have no username by design;
						//   - magicLink() / emailOTP(): a first-time passwordless
						//     sign-in auto-creates the account from just an email.
						// For those, we allow a null username; the user can claim one
						// later from account settings (username is unique when set).
						//
						// We detect them by: the anonymous flag, or the absence of a
						// password credential on the created user. A classic
						// email+password signup carries a password; passwordless does
						// not. So: require a username only when this is a
						// password-based, non-anonymous create.
						// ponytail: this keys off `isAnonymous` + the absence of a
						// `password`/`passwordHash` field on the create payload. If a
						// future Better Auth version stops surfacing those on the
						// create hook, a password signup could slip through without a
						// username — the UI still requires it, so the ceiling is "API
						// callers could create a username-less password account",
						// which account settings can repair. Upgrade path: gate on the
						// request path (/sign-up/email) if the hook gains access to it.
						const isAnonymous = user.isAnonymous === true || user.isAnonymous === 1;
						const hasPassword =
							typeof user.password === "string" ||
							typeof user.passwordHash === "string";
						const username =
							typeof user.username === "string" ? user.username.trim() : "";
						// Only enforce a username when the username plugin is on; with it
						// off there is no username field to fill, so a password signup
						// must be allowed through without one.
						if ((options.usernameEnabled ?? true) && !username && !isAnonymous && hasPassword) {
							throw new Error("Username is required");
						}

						// Email hygiene — only for self-service signups, never for an
						// admin-created user or an anonymous guest (no real email).
						const email = typeof user.email === "string" ? user.email : "";
						const applyHygiene = !isAdminCreate && !isAnonymous && email !== "";
						if (applyHygiene) {
							const norm = normalizeEmail(email);

							// Block disposable/throwaway domains (allowlist overrides).
							if (blockDisposableEmail && isDisposableEmail(norm.domain, emailAllowlist)) {
								throw new APIError("BAD_REQUEST", {
									code: "DISPOSABLE_EMAIL",
									message:
										"Please use a permanent email address. Disposable or temporary email providers aren't allowed.",
								});
							}

							// Dedupe on the normalized key: reject a signup that aliases
							// an existing account (e.g. j.doe+x@gmail == jdoe@gmail). We
							// compare the stored emails' normalized keys. The adapter has
							// no normalized-key column, so we scan by exact email first
							// (cheap, catches the common case) and fall back to comparing
							// the normalized key against candidates sharing the domain.
							// ponytail: domain-scoped scan, O(n) in users on that domain.
							// Fine for a CMS site's user count; upgrade path if it ever
							// matters: persist a `normalized_email` key column + unique
							// index and look it up directly.
							if (emailDedupeEnabled) {
								const adapter = ctx?.context?.adapter;
								if (adapter) {
									// Logical model name is "user" (mapped to the `users`
									// table via modelName). The EmDash adapter can't push a
									// `contains`/`endsWith` email filter down to SQL (see
									// where-pushdown.ts), so fetch a bounded page and compare
									// normalized keys in JS.
									// ponytail: O(n) scan over the first 1000 users, newest
									// not guaranteed. Fine for a CMS's user count; the only
									// aliases this must catch are dot/plus variants of an
									// address Better Auth's own exact-email unique check
									// wouldn't. Upgrade path if the user table grows large:
									// persist a `normalized_email` column + unique index and
									// look it up directly instead of scanning.
									const candidates: Array<{ email?: string }> = await adapter.findMany({
										model: "user",
										limit: 1000,
									});
									const clash = candidates.some(
										(c) => c.email && normalizeEmail(c.email).key === norm.key,
									);
									if (clash) {
										throw new APIError("BAD_REQUEST", {
											code: "EMAIL_ALREADY_REGISTERED",
											message:
												"An account with this email already exists (ignoring dots and +tags). Try signing in instead.",
										});
									}
								}
							}

							// Terms acceptance: required checkbox, store proof. The UI
							// sends `termsAccepted` (a boolean additional field). Reject a
							// signup that didn't accept; stamp the proof so it lands in
							// users.data via the adapter.
							// ponytail: gated on the email sign-up path, NOT on
							// `hasPassword` — Better Auth does not put the password on the
							// user object in this before-hook, so `hasPassword` is false
							// here. Only `/sign-up/email` carries the checkbox; social /
							// passwordless creates (OAuth callback, magic-link, OTP) have
							// no way to show it and must not be rejected. Ceiling: a direct
							// API call to /sign-up/email could still omit the field and be
							// refused (intended); social users aren't asked to accept here
							// (upgrade path: a post-social-signup consent interstitial).
							const isEmailSignup = (ctx?.path ?? "") === "/sign-up/email";
							if (termsRequired && isEmailSignup) {
								const accepted = user.termsAccepted === true || user.termsAccepted === "true";
								if (!accepted) {
									throw new APIError("BAD_REQUEST", {
										code: "TERMS_NOT_ACCEPTED",
										message: "You must accept the terms of service to create an account.",
									});
								}
								user.termsAcceptedAt = new Date().toISOString();
								user.termsVersion = options.termsVersion ?? "";
							}
							// Never persist the transient checkbox value itself.
							delete user.termsAccepted;
						}
						return { data: user };
					},
				},
			},
		},
		emailAndPassword: {
			enabled: true,
			// Mandatory email verification: an unverified user cannot sign in.
			// Better Auth rejects the sign-in with EMAIL_NOT_VERIFIED and (with
			// sendOnSignIn below) re-sends the verification email. This blocks
			// bot-created accounts from becoming usable until the address is
			// confirmed. Admin-configurable (defaults to true).
			requireEmailVerification,
			sendResetPassword: async ({ user, url, token }, request) => {
				// Graceful degradation: if no email pipeline is configured,
				// log and return without throwing. The Better Auth UI will show
				// a generic "check your email" message but the user will never
				// receive one. This is the safest default.
				if (!emailPipeline) {
					console.warn(
						`[better-auth] Password reset requested for ${user.email}, but no email provider is configured.`,
					);
					return;
				}

				const subject = "Reset your password";
				const text = `Click the link below to reset your password.\n\n${url}\n\nIf you didn't request this, you can safely ignore this email.`;
				const html = `<p>Click the link below to reset your password.</p><p><a href="${url}">${url}</a></p><p>If you didn't request this, you can safely ignore this email.</p>`;

				try {
					await emailPipeline.send({ to: user.email, subject, text, html }, "system");
				} catch (err) {
					// Never break auth due to email failure. Log the error for admin
					// visibility, but return successfully so the user flow continues.
					// The UI already shows a generic success message ("check your email"),
					// so a silent failure is acceptable.
					console.error(
						`[better-auth] Failed to send password reset email to ${user.email}:`,
						err instanceof Error ? err.message : String(err),
					);
				}
			},
		},
		// Email verification (mandatory — see requireEmailVerification above).
		// - sendOnSignUp: email the verification link when the account is created.
		// - sendOnSignIn: if an unverified user tries to log in, re-send the
		//   link so they don't have to hunt for the original email.
		// - autoSignInAfterVerification: once they click the link, they're
		//   logged in immediately (no separate login step).
		emailVerification: {
			sendOnSignUp: true,
			sendOnSignIn,
			autoSignInAfterVerification,
			sendVerificationEmail: async ({ user, url }) => {
				if (!emailPipeline) {
					console.warn(
						`[better-auth] Verification email requested for ${user.email}, but no email provider is configured.`,
					);
					return;
				}

				const subject = "Verify your email";
				const text = `Confirm your email address by clicking the link below.\n\n${url}\n\nIf you didn't create an account, you can safely ignore this email.`;
				const html = `<p>Confirm your email address by clicking the link below.</p><p><a href="${url}">${url}</a></p><p>If you didn't create an account, you can safely ignore this email.</p>`;

				try {
					await emailPipeline.send({ to: user.email, subject, text, html }, "system");
				} catch (err) {
					// Never break sign-up because a verification email failed.
					console.error(
						`[better-auth] Failed to send verification email to ${user.email}:`,
						err instanceof Error ? err.message : String(err),
					);
				}
			},
		},
		...(Object.keys(socialProviders).length > 0 ? { socialProviders } : {}),
		// Map Better-Auth's `user` model onto EmDash's `users` columns. The
		// adapter's field-name mapping (via the factory) turns these logical
		// field names into physical column names before any SQL is built.
		// - `name`, `email`, `emailVerified`, `image` (→ `avatar_url`) map to
		//   real columns via the factory.
		// - `bio` is stored in the users.data JSON column (handled by the adapter).
		// - `username`/`displayUsername` live in the usernames collection (handled by adapter).
		user: {
			modelName: "users",
			fields: {
				name: "name",
				email: "email",
				emailVerified: "email_verified",
				image: "avatar_url",
				createdAt: "created_at",
				updatedAt: "updated_at",
			},
			// `bio` is an extra profile field with no real `users` column; the
			// adapter persists it inside the users.data JSON blob (see
			// emdash-adapter.ts) and surfaces it on user reads. Declared here so
			// Better Auth accepts/passes it through. `username`/`displayUsername`
			// are NOT listed — the username plugin owns those fields.
			additionalFields: {
				bio: { type: "string", required: false, input: true },
				// Premium reader: unlocks `access: premium` entries. input:false = users cannot set it themselves.
				premium: { type: "boolean", required: false, input: false, defaultValue: false },
				// Terms acceptance. `termsAccepted` is the transient signup checkbox
				// (input:true, consumed + deleted in the create hook). The stored
				// proof — `termsAcceptedAt` + `termsVersion` — is set server-side
				// (input:false) and persisted in users.data by the adapter.
				...(termsRequired
					? {
							termsAccepted: { type: "boolean", required: false, input: true },
							termsAcceptedAt: { type: "string", required: false, input: false },
							termsVersion: { type: "string", required: false, input: false },
						}
					: {}),
			},
			...(options.deleteAccountEnabled
				? {
						deleteUser: {
							enabled: true,
							// Never orphan an organization (a hosted site): its owner must delete or hand it over first.
							beforeDelete: async (user: { id: string }) => {
								const ctx = await authRef?.$context;
								if (!ctx) return;
								const owned: unknown[] = await ctx.adapter.findMany({
									model: "member",
									where: [
										{ field: "userId", value: user.id },
										{ field: "role", value: "owner" },
									],
									limit: 1,
								});
								if (owned.length) {
									throw new APIError("BAD_REQUEST", { code: "OWNS_ORGANIZATIONS", message: "You still own an organization. Delete it or hand it over first." });
								}
							},
						},
					}
				: {}),
		},
		// account / session / verification live in schemaless plugin storage,
		// so we keep Better-Auth's native field names (no column mapping) and
		// just point each model at its own storage collection via modelName.
		account: { modelName: "account" },
		session: {
		modelName: "session",
		additionalFields: {
			adminTwoFactorVerified: { type: "boolean", required: false, input: false },
		},
	},
		verification: { modelName: "verification" },
		// The `username` plugin adds `username`/`displayUsername` to the USER
		// model (there is no separate "username" model). EmDash's users table
		// has no such columns, so our adapter persists them in the `usernames`
		// plugin-storage collection (unique index on `username`) and augments
		// user reads with them. See emdash-adapter.ts.
		// The `twoFactor` plugin adds per-user TOTP secret + backup codes to
		// plugin storage (`twoFactors` collection) and `twoFactorEnabled` to
		// the user model (stored in users.data JSON). Only enabled when the
		// admin feature flag is set.
		// Admin edits re-send the user's current handle. Better Auth 1.7.25's username plugin
		// checks a claimed handle against the CALLER's id, so an admin saving another user
		// who already has that handle got USERNAME_IS_ALREADY_TAKEN and nothing else saved
		// (this blocked the Premium switch). Drop an unchanged handle so only real changes
		// reach the plugin. Remove when Better Auth compares against the target user.
		hooks: {
			before: createAuthMiddleware(async (ctx) => {
				if (options.requireAdminTwoFactor && ctx.path !== "/get-session" && ctx.path !== "/sign-out") {
					const current = await getSessionFromCtx(ctx);
					if (current && await isTwoFactorAdministrator(db, current.user)) {
						const enrolled = await hasVerifiedAuthenticator(storage, current.user.id);
						if (!allowsAdminTwoFactorAction(!enrolled, enrolled && current.session.adminTwoFactorVerified === true, ctx.path)) {
							throw new APIError("FORBIDDEN", {
								code: "ADMIN_TWO_FACTOR_REQUIRED",
								message: "Verify two-factor authentication before continuing.",
							});
						}
					}
				}
				if (options.twoFactorEmailOtpEnabled && (ctx.path === "/two-factor/send-otp" || ctx.path === "/two-factor/verify-otp") &&
					await getSessionFromCtx(ctx)) {
					throw new APIError("FORBIDDEN", {
						code: "PENDING_SIGN_IN_REQUIRED",
						message: "Email second-factor codes are available during a pending sign-in.",
					});
				}
				if (ctx.path === "/two-factor/enable" && ctx.body?.method === "otp") {
					const current = await getSessionFromCtx(ctx);
					const accounts = current ? await ctx.context.internalAdapter.findAccounts(current.user.id) : [];
					if (!otpOptions || emailPipeline?.isAvailable?.() === false || !current?.user.emailVerified ||
						!accounts.some((account) => account.providerId === "credential") ||
						(options.requireAdminTwoFactor && await isTwoFactorAdministrator(db, current.user))) {
						throw new APIError("FORBIDDEN", {
							code: "EMAIL_SECOND_FACTOR_UNAVAILABLE",
							message: "Email as a second factor requires a password, verified email, and a working email provider.",
						});
					}
				}
				if (ctx.path !== "/admin/update-user") return;
				const body = ctx.body as { userId?: unknown; data?: Record<string, unknown> } | undefined;
				const next = body?.data?.username;
				if (typeof body?.userId !== "string" || typeof next !== "string") return;
				const target = (await ctx.context.adapter.findOne({
					model: "user",
					where: [{ field: "id", value: body.userId }],
				})) as { username?: string | null } | null;
				if (target?.username && target.username === next.trim().toLowerCase()) delete body!.data!.username;
			}),
		},
		plugins: [
			...buildStripePlugins(options, db),
			...(options.twoFactorEnabled
				? [options.requireAdminTwoFactor ? adminTwoFactor(db, storage, otpOptions) : twoFactor({ otpOptions })]
				: []),
			// Admin plugin: user management (create/ban/impersonate/list, string
			// role). It OWNS the user fields role/banned/banReason/banExpires
			// (we don't declare them as additionalFields); the adapter routes
			// them to the users.data JSON blob, never the numeric users.role.
			...(options.adminEnabled ? [admin()] : []),
			// API key plugin: programmatic API keys (create/list/verify/revoke).
			// Keys are stored hashed in the `apikey` plugin-storage collection via
			// the adapter. Only enabled when the admin feature flag is set.
			...(options.apiKeyEnabled ? [apiKey()] : []),
			// Passkey plugin: passwordless WebAuthn sign-in + registration. The
			// relying-party id/origin are derived from the canonical base URL (see
			// passkeyRp above) so credentials bind to the host users authenticate
			// on. Credentials persist to the `passkey` plugin-storage collection
			// via the adapter. Only enabled when the feature flag is set.
			...(options.passkeyEnabled
				? [
						passkey({
							rpID: passkeyRp.rpID,
							rpName: passkeyRp.rpName,
							origin: passkeyRp.origin,
						}),
					]
				: []),
			// Organization plugin: multi-tenancy. Teams are opt-in and must match
			// the client plugin's teams flag. All models persist to plugin
			// storage via the adapter (no migration).
			...(options.orgEnabled
				? [organization(buildOrganizationPluginOptions(options, emailPipeline) as OrganizationPluginOptions)]
				: []),
			// OIDC / OAuth 2.1 provider. Registers `jwt()` (JWKS + verifiable JWT
			// access tokens; also exposes /api/auth/jwks) and `oauthProvider()`,
			// which turns this site into an OpenID Connect identity provider. The
			// redirect screens are the plugin's own prebuilt pages:
			//   - loginPage   `/login`  (existing Better Auth UI sign-in alias)
			//   - consentPage `/auth/oauth-consent`  (Better Auth UI oauth view)
			//   - signUp.page `/auth/oauth-sign-up`  (OIDC prompt=create)
			// Clients/tokens/consents persist to plugin storage via the adapter.
			// Only registered when the feature flag is on (same opt-in pattern as
			// the other plugins), so it's fully inert for sites that don't enable
			// it. jwt() MUST be registered alongside oauthProvider() — the
			// provider signs ID/JWT access tokens with it.
			...(options.oidcProviderEnabled
				? [
						jwt(),
						oauthProvider({
							loginPage: "/login",
							consentPage: "/auth/oauth-consent",
							signUp: { page: "/auth/oauth-sign-up" },
							// Standard OIDC scopes. `openid` is what makes this an OIDC
							// (not plain OAuth 2.1) server; profile/email expose the
							// matching UserInfo claims; offline_access yields refresh
							// tokens. Extend here for custom resource scopes.
							scopes: ["openid", "profile", "email", "offline_access"],
						}),
					]
				: []),
			// Magic-link (passwordless email link) sign-in. Sends the link via the
			// EmDash email pipeline, mirroring the verification/reset emails above.
			// When no pipeline is configured we log and no-op (the UI still shows a
			// generic "check your email"), so the site never throws. Only when the
			// flag is on.
			...(options.magicLinkEnabled
				? [
						magicLink({
							// Single-use tokens are stored as a hash, so a database read cannot sign anyone in.
							storeToken: "hashed",
							sendMagicLink: async ({ email, url }) => {
								if (!emailPipeline) {
									console.warn(
										`[better-auth] Magic link requested for ${email}, but no email provider is configured.`,
									);
									return;
								}
								const subject = "Your sign-in link";
								const text = `Click the link below to sign in.\n\n${url}\n\nIf you didn't request this, you can safely ignore this email.`;
								const html = `<p>Click the link below to sign in.</p><p><a href="${url}">${url}</a></p><p>If you didn't request this, you can safely ignore this email.</p>`;
								try {
									await emailPipeline.send({ to: email, subject, text, html }, "system");
								} catch (err) {
									console.error(
										`[better-auth] Failed to send magic link to ${email}:`,
										err instanceof Error ? err.message : String(err),
									);
								}
							},
						}),
					]
				: []),
			// Email-OTP (passwordless emailed code) for sign-in, verification, and
			// password reset. Same email-pipeline + graceful-degradation pattern.
			...(options.emailOtpEnabled
				? [
						emailOTP({
							// Codes are stored as a hash, so a database read does not reveal live codes.
							storeOTP: "hashed",
							sendVerificationOTP: async ({ email, otp, type }) => {
								if (!emailPipeline) {
									console.warn(
										`[better-auth] Email OTP (${type}) requested for ${email}, but no email provider is configured.`,
									);
									return;
								}
								const subject =
									type === "sign-in"
										? "Your sign-in code"
										: type === "forget-password"
											? "Your password reset code"
											: "Your verification code";
								const text = `Your code is ${otp}. It expires shortly. If you didn't request this, you can safely ignore this email.`;
								const html = `<p>Your code is <strong>${otp}</strong>.</p><p>It expires shortly. If you didn't request this, you can safely ignore this email.</p>`;
								try {
									await emailPipeline.send({ to: email, subject, text, html }, "system");
								} catch (err) {
									console.error(
										`[better-auth] Failed to send email OTP to ${email}:`,
										err instanceof Error ? err.message : String(err),
									);
								}
							},
						}),
					]
				: []),
			// Anonymous (guest) sessions. `signIn.anonymous()` creates a throwaway
			// user; the create hook above skips the username requirement for it.
			// Only when the flag is on.
			...(options.anonymousEnabled ? [anonymous()] : []),
			// Multi-session: multiple concurrent accounts per browser + switch
			// active. Sessions live in the existing `session` collection. The
			// EmDash session bridge re-runs on set-active (route.ts). Only when on.
			...(options.multiSessionEnabled ? [multiSession()] : []),
			// Generic OAuth: extra OIDC/OAuth providers from operator config.
			// Registered only when at least one provider config is present (empty
			// config is a no-op, so we skip it entirely to avoid a dead plugin).
			...(options.genericOAuthConfig && options.genericOAuthConfig.length > 0
				? [genericOAuth({ config: options.genericOAuthConfig })]
				: []),
			// Have I Been Pwned: reject breached passwords at sign-up / change.
			// Pure server, no storage, no UI. Only when the flag is on.
			...(options.hibpEnabled ? [haveIBeenPwned()] : []),
			// Cloudflare Turnstile on sign-up / email sign-in / password reset.
			// Only when a secret is configured; the browser sends the token in
			// x-captcha-response (default endpoints are those three). The widget
			// is rendered by the auth UI when the matching site key is set.
			...(options.turnstileSecretKey
				? [
						captcha({
							provider: "cloudflare-turnstile",
							secretKey: options.turnstileSecretKey,
							// Defaults are the three below minus /sign-in/username. The username
							// plugin is always registered, so without it a bot could skip the
							// check by signing in with a username instead of an e-mail. The UI
							// captcha plugin sends the token on every request from these forms.
							endpoints: [
								"/sign-up/email",
								"/sign-in/email",
								"/sign-in/username",
								"/request-password-reset",
							],
						}),
					]
				: []),
			// Audit log: capture auth events to EmDash plugin storage via a custom
			// storage backend (no migration). Non-blocking so it never delays an
			// auth response; PII hash-redacted so raw secrets/bodies aren't stored
			// (IP + user-agent still captured for forensics). Retention sweep runs
			// in the background off auth traffic; days come from the setting (0 =
			// keep forever → sweep disabled). Only when the flag is on.
			...(options.auditLogEnabled
				? [
						auditLog({
							nonBlocking: true,
							piiRedaction: { enabled: true, strategy: "hash" },
							retention:
								(options.auditLogRetentionDays ?? 0) > 0
									? { enabled: true, days: options.auditLogRetentionDays as number }
									: { enabled: false, days: 0 },
							storage: createAuditLogStorage(storage.auditLogs),
							// Suppress the audit viewer's OWN reads from the log it's
							// reading. Without this, every open of the admin page or the
							// account "Recent activity" card logs an `audit-log:list` /
							// `audit-log::id` entry, which — because viewing the log is
							// itself the most frequent action once it's on — quickly
							// drowns the real security events (sign-ins, bans, OAuth
							// grants) the feature exists to surface. `paths` can't do this
							// (it's an allowlist, not a denylist), so filter by the
							// already-captured action name instead.
							beforeLog: async (entry) => {
								if (entry.action.startsWith("audit-log:")) return null;
								// Same for other read-only polling: every page load calls
								// get-session and the admin/organization UIs call
								// <plugin>:has-permission several times. They are not security events and buried
								// real ones (sign-ins, bans) under hundreds of rows.
								if (entry.action === "get-session" || entry.action.endsWith(":has-permission")) {
									return null;
								}
								return entry;
							},
						}),
					]
				: []),
			// Username plugin: public handle + username sign-in. On by default
			// (always shipped); operators can turn it off. The captcha endpoints
			// list above includes /sign-in/username only matters while this is on.
			...((options.usernameEnabled ?? true) ? [username()] : []),
			...(options.serverExtensionPlugins ?? []),
		],
		advanced: {
			// Cloudflare sends the client address in cf-connecting-ip; the default (x-forwarded-for)
			// is missing there, so sessions and audit entries had no IP.
			ipAddress: { ipAddressHeaders: ["cf-connecting-ip", "x-forwarded-for"] },
			// D1 has no native joins config need; keep defaults. Ensure we don't
			// try to use database-generated ids (our adapter makes ULIDs).
			database: {
				generateId: false,
			},
		},
	});
	authRef = auth;
	return auth;
}

export type BetterAuthInstance = ReturnType<typeof createBetterAuth>;
