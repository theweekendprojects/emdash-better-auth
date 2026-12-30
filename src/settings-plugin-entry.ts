/**
 * Runtime entrypoint for the Better Auth settings companion plugin.
 *
 * This is the module the `format: "native"` descriptor (in index.ts) points at
 * via `entrypoint`. EmDash imports it and calls `createPlugin()` to instantiate
 * the plugin in-process.
 *
 * WHY A CUSTOM ADMIN PAGE (not `settingsSchema`):
 * EmDash's declarative `admin.settingsSchema` auto-renders a form, but that form
 * is only surfaced through the admin "Plugins" manager page, which first calls
 * the `/_emdash/api/admin/plugins` list endpoint. On this EmDash version that
 * endpoint 500s (a pre-existing core bug unrelated to this plugin — it throws
 * before our plugin is even reached), so a `settingsSchema` form never displays.
 *
 * So we use the same mechanism `emdash-smtp` uses instead: declare an
 * `admin.pages` entry (its own sidebar link + route) and a `routes.admin`
 * handler that renders a Block Kit form and persists values via `ctx.kv`. That
 * path has its own URL and never touches the broken list endpoint, so it works
 * today. The auth provider reads the saved values back at request time via
 * `getPluginSettings(SETTINGS_PLUGIN_ID)` (see route.ts + settings.ts).
 *
 * STORAGE LAYOUT: we write each field as its own kv key `settings:<field>`.
 * `ctx.kv.set("settings:x", v)` persists to the options table under
 * `plugin:<id>:settings:x` — exactly the prefix `getPluginSettings(<id>)` reads
 * back — so the admin page and the auth route agree on the same values with no
 * translation. (Verified against EmDash's createKVAccess + getPluginSettings.)
 *
 * SECURITY (authorization): the `routes.admin` handler below reads/writes the
 * Better Auth secret and OAuth credentials, so it is declared with
 * `permission: "plugins:manage"` (= Role.ADMIN). EmDash enforces that at the
 * `/_emdash/api/plugins/<id>/admin` API layer via `requirePerm`, so only admins
 * can read or change these values; lower roles get 403. The admin page shell is
 * only login-gated, but no sensitive data is exposed there — every read/write
 * goes through the guarded route. See the route declaration for the full note.
 *
 * SECURITY (at rest): secret fields are stored in the database (masked in the
 * UI via `secret_input`/`has_value`, not encrypted at rest), the same way
 * emdash-smtp stores its API key. See settings.ts for the full tradeoff note.
 */

import { definePlugin, invalidateSchemaObjectCache, SchemaRegistry } from "emdash";
import { getDb } from "emdash/runtime";

import { accountMenuPageFragmentHandler } from "./account-menu-fragment.js";
import {
	EDIT_SECRETS_FLAG,
	SETTINGS_ADMIN_PAGE_PATH,
	SETTINGS_KEYS,
	SETTINGS_PLUGIN_ID,
	SOCIAL_PROVIDERS,
	editSocialFlag,
	flagValue,
	providerClientIdKey,
	providerClientSecretKey,
	readKvSettings,
	resolveSettings,
	writeKvSettings,
} from "./settings.js";
import { operatorPathsFor } from "./operator-console.js";

// Keep in sync with the version reported by the descriptor factory
// (betterAuthSettingsPlugin in index.ts) and the package version.
export const SETTINGS_PLUGIN_VERSION = "0.16.0";

/** Block Kit form submit action ids. */
const SAVE_ACTION_ID = "save_auth";
const REQUIRE_ADMIN_TWO_FACTOR_FIELD = "requireAdminTwoFactor";
/** Adds the `access` field (public / members / premium) to every collection that has pages. */
const ADD_ACCESS_FIELD_ACTION_ID = "add_access_field";
/** One save action per social provider form, e.g. `save_social:google`. */
function socialSaveActionId(providerId: string): string {
	return `save_social:${providerId}`;
}

/** Minimal shape of the admin interaction payload we care about. */
interface AdminInteraction {
	type?: string;
	action_id?: string;
	values?: Record<string, unknown>;
}

/** A rendered admin page: Block Kit elements + optional toast. */
interface AdminPage {
	blocks: unknown[];
	toast?: { message: string; type: "info" | "success" | "error" };
}

/**
 * Build the settings page from the current saved values. Secret fields render
 * with `has_value` (never the value itself) so the UI shows "configured"
 * without exposing the secret.
 */
function buildSettingsPage(
	saved: Record<string, unknown>,
	toast?: AdminPage["toast"],
): AdminPage {
	const str = (v: unknown) => (typeof v === "string" ? v : "");
	const hasVal = (v: unknown) => typeof v === "string" && v.trim() !== "";
	// Coerce a stored value (saved as a string by the form, or a number) to a
	// non-negative integer for the number_input's initial_value, falling back to
	// `fallback` for empty/absent/invalid — mirrors coerceNonNegativeInt in
	// settings.ts so the field shows the same value the auth route resolves.
	const num = (v: unknown, fallback: number) => {
		if (v === undefined || v === null || v === "") return fallback;
		const n = typeof v === "number" ? v : Number(String(v).trim());
		return Number.isFinite(n) && n >= 0 ? Math.floor(n) : fallback;
	};
	// FieldCondition shorthand: a field with `cond(X)` only renders when the
	// in-form toggle X is on — client-side, no save round-trip (verified Block
	// Kit `condition` support, same mechanism emdash-ai-search uses to lock its
	// connection secrets). Used to collapse all the sensitive inputs behind an
	// "unlock" toggle so browser autofill / a stray Save can't clobber them.
	const cond = (field: string) => ({ field, eq: true });
	// Single unlock toggle guarding every secret in the CORE form (session
	// signing key + Stripe keys). One switch for the lot keeps the form short;
	// per-social-provider cards get their own unlock (below). Shared with the
	// save path (settings.ts) so the UI gate and the server gate can't drift.
	const EDIT_SECRETS = EDIT_SECRETS_FLAG;

	const blocks: unknown[] = [
		{ type: "header", text: "Better Auth" },
		{
			type: "context",
			text: "Configure Better Auth without redeploying. Blank fields fall back to the matching Worker env var (e.g. BETTER_AUTH_SECRET, BETTER_AUTH_URL, and per-provider <PROVIDER>_CLIENT_ID/SECRET), then to built-in defaults.",
		},
		{ type: "divider" },
		// Read-only view of the stored secrets (masked) + a locked banner, so an
		// admin can see what's configured without an editable box exposed to
		// autofill. The actual inputs are inside the form below, hidden behind
		// the "Edit secrets" toggle. Mirrors emdash-ai-search's locked
		// connection-settings pattern.
		{
			type: "fields",
			fields: [
				{
					label: "Better Auth secret",
					value: hasVal(saved[SETTINGS_KEYS.betterAuthSecret])
						? "•••••••• (stored)"
						: "— not set (uses BETTER_AUTH_SECRET env) —",
				},
				{
					label: "Stripe secret key",
					value: hasVal(saved[SETTINGS_KEYS.stripeSecretKey]) ? "•••••••• (stored)" : "— not set —",
				},
				{
					label: "Stripe webhook secret",
					value: hasVal(saved[SETTINGS_KEYS.stripeWebhookSecret])
						? "•••••••• (stored)"
						: "— not set —",
				},
			],
		},
		{
			type: "banner",
			variant: "default",
			title: "🔒 Secrets are locked",
			description:
				"The session signing key and Stripe keys are shown read-only above to prevent accidental overwrites (browser autofill is the usual culprit). Turn on “Edit secrets” in the form below to change them.",
		},
		{ type: "divider" },
		{
			type: "form",
			block_id: "better-auth-settings",
			// Fields are grouped by concern for readability: email verification
			// first, then feature-plugin toggles, then billing (toggle + keys),
			// then the identity-provider toggle, then branding, then the signing
			// secret last. This is a single form (one Save) — Block Kit forms hold
			// only inputs, so the grouping is by order; the identity + username
			// status cues live in the context blocks after the form.
			fields: [
				// --- Sign-up --------------------------------------------------------
				{
					type: "toggle",
					action_id: SETTINGS_KEYS.signUpEnabled,
					label: "Allow new sign-ups",
					description:
						"Let visitors create their own account (email, social, magic link). Turn off to keep this site invite-only: existing users can still sign in, and administrators can still add users.",
					initial_value: flagValue(saved, SETTINGS_KEYS.signUpEnabled),
				},
				// --- Email verification -------------------------------------------
				{
					type: "toggle",
					action_id: SETTINGS_KEYS.requireEmailVerification,
					label: "Require email verification",
					description:
						"Block unverified accounts from signing in. Needs a working email provider (Settings → Email).",
					initial_value: flagValue(saved, SETTINGS_KEYS.requireEmailVerification),
				},
				{
					type: "toggle",
					action_id: SETTINGS_KEYS.sendOnSignIn,
					label: "Re-send verification on sign-in",
					description: "Re-send the link when an unverified user tries to log in.",
					initial_value: flagValue(saved, SETTINGS_KEYS.sendOnSignIn),
					// Only meaningful when verification is required — hide otherwise.
					condition: cond(SETTINGS_KEYS.requireEmailVerification),
				},
				{
					type: "toggle",
					action_id: SETTINGS_KEYS.autoSignInAfterVerification,
					label: "Auto sign-in after verification",
					description: "Log the user in immediately when they click the verification link.",
					initial_value: flagValue(saved, SETTINGS_KEYS.autoSignInAfterVerification),
					condition: cond(SETTINGS_KEYS.requireEmailVerification),
				},
				// --- Feature plugins ----------------------------------------------
				{
					type: "toggle",
					action_id: SETTINGS_KEYS.twoFactorEnabled,
					label: "Enable two-factor authentication (TOTP)",
					description:
						"Allow users to enable TOTP 2FA via their account settings. When enabled, users can enroll with an authenticator app and use backup codes for recovery.",
					initial_value: resolveSettings(saved, {}).twoFactorEnabled,
				},
				{
					type: "toggle",
					action_id: REQUIRE_ADMIN_TWO_FACTOR_FIELD,
					label: "Require an authenticator for administrators",
					description: "Administrators must enroll and verify an authenticator or use a backup code. Turning this policy off preserves their enrollment.",
					initial_value: resolveSettings(saved, {}).twoFactorPolicy === "required-admins",
					condition: cond(SETTINGS_KEYS.twoFactorEnabled),
				},
				{
					type: "toggle",
					action_id: SETTINGS_KEYS.usernameEnabled,
					label: "Enable usernames",
					description:
						"Public handles and username sign-in. On by default. Off: no username field on sign-up or in account settings, and users sign in with e-mail only.",
					initial_value: flagValue(saved, SETTINGS_KEYS.usernameEnabled),
				},
				{
					type: "toggle",
					action_id: SETTINGS_KEYS.passkeyEnabled,
					label: "Enable passkey sign-in (WebAuthn)",
					description:
						"Allow passwordless sign-in with device biometrics or security keys (Touch ID, Face ID, Windows Hello). Users register and manage passkeys from their account settings; the login page shows a 'Sign in with a passkey' button.",
					initial_value: flagValue(saved, SETTINGS_KEYS.passkeyEnabled),
				},
				{
					type: "toggle",
					action_id: SETTINGS_KEYS.apiKeyEnabled,
					label: "Enable API keys",
					description:
						"Let users create, copy, and revoke programmatic API keys from an account security card. Keys are stored hashed; the raw key is shown only once at creation.",
					initial_value: flagValue(saved, SETTINGS_KEYS.apiKeyEnabled),
				},
				{
					type: "toggle",
					action_id: SETTINGS_KEYS.adminEnabled,
					label: "Enable admin user management",
					description:
						"Registers the Better Auth admin plugin: create users, ban/unban, impersonate, and assign an auth role. Stored alongside each EmDash user; does not change EmDash's own role levels.",
					initial_value: flagValue(saved, SETTINGS_KEYS.adminEnabled),
				},
				{
					type: "toggle",
					action_id: SETTINGS_KEYS.operatorAdminInEmdashAdmin,
					label: "Operator UI only in EmDash admin",
					description:
						"When on, public /admin and /audit-log return 404 and the account dashboard hides Administration links. Staff open user management and the audit log from the links below (under /_emdash/better-auth/…), still gated by EmDash role ≥ 50.",
					initial_value: flagValue(saved, SETTINGS_KEYS.operatorAdminInEmdashAdmin),
				},
				{
					type: "toggle",
					action_id: SETTINGS_KEYS.orgEnabled,
					label: "Enable organizations (multi-tenancy)",
					description:
						"Registers the Better Auth organization plugin: users can create organizations, invite members, and switch between them. No database migration required.",
					initial_value: flagValue(saved, SETTINGS_KEYS.orgEnabled),
				},
				{
					type: "toggle",
					action_id: SETTINGS_KEYS.teamsEnabled,
					label: "Enable organization teams",
					description: "Adds teams within each organization.",
					initial_value: flagValue(saved, SETTINGS_KEYS.teamsEnabled),
					// Teams only matter with orgs on — show the toggle only then
					// (replaces the old always-visible "has no effect" caveat).
					condition: cond(SETTINGS_KEYS.orgEnabled),
				},
				// --- Identity provider (OIDC / OAuth 2.1) -------------------------
				{
					type: "toggle",
					action_id: SETTINGS_KEYS.oidcProviderEnabled,
					label: "Enable OIDC / OAuth 2.1 identity provider",
					description:
						"Turn this site into an OpenID Connect provider so other applications can let users 'Sign in with " +
						"this site'. Registers the JWT + OAuth provider plugins; discovery is served at /api/auth/.well-known/openid-configuration. " +
						"Users manage authorized apps from their account; OAuth clients are created from the account 'OAuth clients' tab.",
					initial_value: flagValue(saved, SETTINGS_KEYS.oidcProviderEnabled),
				},
				// --- Passwordless sign-in -----------------------------------------
				{
					type: "toggle",
					action_id: SETTINGS_KEYS.magicLinkEnabled,
					label: "Enable magic-link sign-in",
					description:
						"Passwordless sign-in: the user enters their email and receives a one-click sign-in link. Needs a working email provider (Settings → Email).",
					initial_value: flagValue(saved, SETTINGS_KEYS.magicLinkEnabled),
				},
				{
					type: "toggle",
					action_id: SETTINGS_KEYS.twoFactorEmailOtpEnabled,
					label: "Offer email codes as a second factor",
					description: "Users with a password and verified email can choose an emailed second factor. Keep email delivery available for enrolled users. Required administrator 2FA still uses an authenticator or backup code.",
					initial_value: flagValue(saved, SETTINGS_KEYS.twoFactorEmailOtpEnabled),
					condition: cond(SETTINGS_KEYS.twoFactorEnabled),
				},
				{
					type: "toggle",
					action_id: SETTINGS_KEYS.emailOtpEnabled,
					label: "Enable email one-time codes (OTP)",
					description:
						"Passwordless sign-in, email verification, and password reset via a short code emailed to the user. Needs a working email provider (Settings → Email).",
					initial_value: flagValue(saved, SETTINGS_KEYS.emailOtpEnabled),
				},
				{
					type: "toggle",
					action_id: SETTINGS_KEYS.anonymousEnabled,
					label: "Enable guest (anonymous) sessions",
					description:
						"Show a 'Continue as guest' button so visitors can get an authenticated session without signing up, then link a real account later. Guest users have no username until they claim one.",
					initial_value: flagValue(saved, SETTINGS_KEYS.anonymousEnabled),
				},
				// --- Sessions -----------------------------------------------------
				{
					type: "toggle",
					action_id: SETTINGS_KEYS.multiSessionEnabled,
					label: "Enable multiple accounts per browser",
					description:
						"Let a browser stay signed in to several accounts at once and switch between them from the user menu. The admin session always follows the active account.",
					initial_value: flagValue(saved, SETTINGS_KEYS.multiSessionEnabled),
				},
				// --- Security -----------------------------------------------------
				{
					type: "toggle",
					action_id: SETTINGS_KEYS.hibpEnabled,
					label: "Reject breached passwords (Have I Been Pwned)",
					description:
						"Block passwords found in known data breaches at sign-up and password change. Only the first 5 characters of the password's SHA-1 hash are sent to the HIBP range API — the password itself never leaves the server.",
					initial_value: flagValue(saved, SETTINGS_KEYS.hibpEnabled),
				},
				// --- Email hygiene ------------------------------------------------
				{
					type: "toggle",
					action_id: SETTINGS_KEYS.emailDedupeEnabled,
					label: "Collapse Gmail dot/plus aliases (one account per person)",
					description:
						"Treats j.doe+tag@gmail.com and jdoe@gmail.com as the same person, so one email can't open several accounts. Blocks only NEW sign-ups that alias an existing account; the real address is still used for login and email.",
					initial_value: flagValue(saved, SETTINGS_KEYS.emailDedupeEnabled),
				},
				{
					type: "toggle",
					action_id: SETTINGS_KEYS.blockDisposableEmail,
					label: "Block disposable / throwaway email addresses",
					description:
						"Reject sign-ups from thousands of known temporary-email providers (Mailinator, Guerrilla Mail, 10MinuteMail, …). Users see a clear 'use a permanent email' message. Add trusted domains to the allowlist below to let specific ones through (e.g. a privacy relay).",
					initial_value: flagValue(saved, SETTINGS_KEYS.blockDisposableEmail),
				},
				{
					type: "text_input",
					action_id: SETTINGS_KEYS.emailAllowlist,
					label: "Disposable-block allowlist (domains)",
					placeholder: "duck.com, relay.firefox.com",
					initial_value: str(saved[SETTINGS_KEYS.emailAllowlist]),
					// Only meaningful when the disposable block is on.
					condition: cond(SETTINGS_KEYS.blockDisposableEmail),
				},
				// --- Terms of service --------------------------------------------
				{
					type: "toggle",
					action_id: SETTINGS_KEYS.termsRequired,
					label: "Require accepting terms at sign-up",
					description:
						"Show a required 'I agree to the terms' checkbox on the sign-up form and store proof (timestamp + version) on each account. Sign-up is refused until it's ticked. Add the links and bump the version below.",
					initial_value: flagValue(saved, SETTINGS_KEYS.termsRequired),
				},
				{
					type: "text_input",
					action_id: SETTINGS_KEYS.termsUrl,
					label: "Terms of service URL",
					placeholder: "https://example.com/terms",
					initial_value: str(saved[SETTINGS_KEYS.termsUrl]),
					condition: cond(SETTINGS_KEYS.termsRequired),
				},
				{
					type: "text_input",
					action_id: SETTINGS_KEYS.privacyUrl,
					label: "Privacy policy URL",
					placeholder: "https://example.com/privacy",
					initial_value: str(saved[SETTINGS_KEYS.privacyUrl]),
					condition: cond(SETTINGS_KEYS.termsRequired),
				},
				{
					type: "text_input",
					action_id: SETTINGS_KEYS.termsVersion,
					label: "Terms version",
					placeholder: "2026-01-01",
					initial_value: str(saved[SETTINGS_KEYS.termsVersion]),
					condition: cond(SETTINGS_KEYS.termsRequired),
				},
				{
					type: "toggle",
					action_id: SETTINGS_KEYS.turnstileEnabled,
					label: "Bot protection on auth pages (Cloudflare Turnstile)",
					description:
						"Show a Turnstile check on sign-up, sign-in and password reset. Free from Cloudflare. Needs both the site key below and the secret key (under Edit secrets); the check only turns on when both are set.",
					initial_value: flagValue(saved, SETTINGS_KEYS.turnstileEnabled),
				},
				{
					type: "text_input",
					action_id: SETTINGS_KEYS.turnstileSiteKey,
					label: "Turnstile site key (public)",
					placeholder: "0x4AAAAAAA...",
					initial_value: str(saved[SETTINGS_KEYS.turnstileSiteKey]),
				},
				{
					type: "toggle",
					action_id: SETTINGS_KEYS.deleteAccountEnabled,
					label: "Let users delete their own account",
					description:
						"Adds a Delete account card to the Profile page. Deleting is refused while the user still owns an organization, so nothing is orphaned.",
					initial_value: flagValue(saved, SETTINGS_KEYS.deleteAccountEnabled),
				},
				{
					type: "toggle",
					action_id: SETTINGS_KEYS.contentAccessEnabled,
					label: "Members-only and premium content",
					description:
						"Entries whose Access field is Members or Premium are hidden or locked for readers who are not signed in (or not premium). Turn off to treat every entry as public. Only collections that have an Access field are affected.",
					initial_value: flagValue(saved, SETTINGS_KEYS.contentAccessEnabled),
				},
				{
					type: "toggle",
					action_id: SETTINGS_KEYS.siteLoginRequired,
					label: "Require sign-in to view the site",
					description:
						"For intranets and internal docs: visitors who are not signed in are sent to the sign-in page, and search and uploaded files (images, PDFs) answer 401. Turn sign-up off (above) and create the accounts yourself, otherwise anyone can register and read. Files in the site's public folder are served by the host and stay open.",
					initial_value: flagValue(saved, SETTINGS_KEYS.siteLoginRequired),
				},
				{
					type: "toggle",
					action_id: SETTINGS_KEYS.accountMenuOnSitePages,
					label: "Show account menu on site pages",
					description:
						"Off by default. When on, injects a small Sign in / Account control on public content pages via EmDash page fragments (client checks /api/auth/get-session). Skips auth and account routes. Sites that prefer native header links can leave this off and link to /account or /auth/sign-in in the theme.",
					initial_value: flagValue(saved, SETTINGS_KEYS.accountMenuOnSitePages),
				},
				{
					type: "toggle",
					action_id: SETTINGS_KEYS.genericOAuthEnabled,
					label: "Enable extra OAuth / OIDC providers",
					description:
						"Register additional sign-in providers (Keycloak, Okta, Auth0, Microsoft Entra, …) defined in the GENERIC_OAUTH_CONFIG Worker env var (a JSON array). Has no effect until at least one provider is configured there.",
					initial_value: flagValue(saved, SETTINGS_KEYS.genericOAuthEnabled),
				},
				// --- Audit log ----------------------------------------------------
				{
					type: "toggle",
					action_id: SETTINGS_KEYS.auditLogEnabled,
					label: "Enable audit logging",
					description:
						"Record auth events (sign-in/up, password & email changes, 2FA, admin ban/impersonate) with IP, user-agent, and inferred severity. Admins see a site-wide log at /audit-log; each user sees their own 'Recent activity' in their account. Writes are non-blocking and PII is redacted.",
					initial_value: flagValue(saved, SETTINGS_KEYS.auditLogEnabled),
				},
				// Retention only matters when audit logging is on. Uses a live
				// `condition` (shows/hides instantly as the toggle flips, no Save
				// needed) rather than a save-reload. `number_input` makes it
				// numeric-only; it has no description slot, so the compliance
				// guidance lives in a context note below. `min: 0` (0 = forever).
				{
					type: "number_input",
					action_id: SETTINGS_KEYS.auditLogRetentionDays,
					label: "Audit log retention (days)",
					initial_value: num(saved[SETTINGS_KEYS.auditLogRetentionDays], 365),
					min: 0,
					condition: cond(SETTINGS_KEYS.auditLogEnabled),
				},
				{
					type: "number_input",
					action_id: SETTINGS_KEYS.maxSessionsPerUser,
					label: "Sessions kept per user (0 = unlimited)",
					initial_value: num(saved[SETTINGS_KEYS.maxSessionsPerUser], 25),
					min: 0,
				},
				// --- Subscription billing (Stripe) --------------------------------
				{
					type: "toggle",
					action_id: SETTINGS_KEYS.billingEnabled,
					label: "Enable subscription billing (Stripe)",
					description:
						"Registers the Better Auth Stripe plugin and adds a Billing tab to each user's account. Requires the Stripe secret key and webhook secret below, plus plans configured in the site's auth config.",
					initial_value: flagValue(saved, SETTINGS_KEYS.billingEnabled),
				},
				// --- Branding (non-sensitive, always editable) --------------------
				{
					type: "text_input",
					action_id: SETTINGS_KEYS.baseUrl,
					label: "Canonical site URL",
					placeholder: "https://example.com",
					initial_value: str(saved[SETTINGS_KEYS.baseUrl]),
				},
				{
					type: "text_input",
					action_id: SETTINGS_KEYS.accentColor,
					label: "Accent color",
					placeholder: "#0066cc",
					description:
						"A hex or rgb()/hsl()/oklch() colour. Themes the login, account, admin, and organization pages to match your brand. Leave blank for the default blue.",
					initial_value: str(saved[SETTINGS_KEYS.accentColor]),
				},
				{
					type: "text_input",
					action_id: SETTINGS_KEYS.authPanelImageUrl,
					label: "Sign-in page image",
					placeholder: "https://.../cover.jpg",
					description:
						"Background image for the panel beside the sign-in / sign-up form (desktop). A dark overlay keeps the text readable. Leave blank for the accent gradient.",
					initial_value: str(saved[SETTINGS_KEYS.authPanelImageUrl]),
				},
				// --- Secrets (LOCKED by default) ----------------------------------
				// All credential fields are hidden behind this one unlock toggle so
				// browser autofill / a stray Save can't overwrite a good secret with
				// junk (the exact trap that bit us during testing). Current state is
				// shown read-only above the form (a `fields` block); flip this to
				// edit. The save path (writeKvSettings) also refuses to touch any
				// secret unless this toggle came back true — belt and suspenders.
				{
					type: "toggle",
					action_id: EDIT_SECRETS,
					label: "🔓 Edit secrets (session key, Turnstile, Stripe keys)",
					description:
						"Off by default so stored secrets can't be accidentally overwritten. Turn on to reveal and change the fields below.",
					initial_value: false,
				},
				{
					type: "secret_input",
					action_id: SETTINGS_KEYS.betterAuthSecret,
					label: "Better Auth secret (session signing key — blank keeps the stored/Worker value)",
					has_value: hasVal(saved[SETTINGS_KEYS.betterAuthSecret]),
					condition: cond(EDIT_SECRETS),
				},
				{
					type: "secret_input",
					action_id: SETTINGS_KEYS.turnstileSecretKey,
					label: "Turnstile secret key",
					has_value: hasVal(saved[SETTINGS_KEYS.turnstileSecretKey]),
					condition: cond(EDIT_SECRETS),
				},
				{
					type: "secret_input",
					action_id: SETTINGS_KEYS.stripeSecretKey,
					label: "Stripe secret key",
					has_value: hasVal(saved[SETTINGS_KEYS.stripeSecretKey]),
					condition: cond(EDIT_SECRETS),
				},
				{
					type: "secret_input",
					action_id: SETTINGS_KEYS.stripeWebhookSecret,
					label: "Stripe webhook signing secret",
					has_value: hasVal(saved[SETTINGS_KEYS.stripeWebhookSecret]),
					condition: cond(EDIT_SECRETS),
				},
			],
			submit: { label: "Save settings", action_id: SAVE_ACTION_ID },
		},
		{
			type: "context",
			text: "Security: secret fields are stored in the database (masked here, not encrypted at rest) — the same as other EmDash plugins. For the strongest posture on the session signing key, leave 'Better Auth secret' blank and keep BETTER_AUTH_SECRET as a Worker secret.",
		},
		{
			type: "form",
			block_id: "add-access-field",
			fields: [],
			submit: { label: "Add the Access field to my content types", action_id: ADD_ACCESS_FIELD_ACTION_ID },
		},
		{
			type: "context",
			text: "Members-only and premium content: authors pick Public, Members or Premium in an 'Access' dropdown on each post or page. The button above adds that dropdown to every content type that has pages (it skips those that already have it). Pages are found by the type's URL pattern, or `/<type>/<slug>` when none is set; if your theme uses other addresses, set the URL pattern on the type in EmDash.",
		},
		{
			type: "context",
			// Username is always on (no toggle) — recorded here so it's visible.
			text: "Always on: every account has a required username (public identity used for bylines and username sign-in). Email stays required for recovery and is never shown publicly.",
		},
		{
			type: "context",
			text: `Billing (Stripe): after enabling, register a webhook in your Stripe dashboard pointing at ${str(saved[SETTINGS_KEYS.baseUrl]).replace(/\/+$/, "") || "https://<your-site>"}/api/auth/stripe/webhook for the events checkout.session.completed, customer.subscription.created, .updated, and .deleted — then paste its signing secret above. Plans (price IDs) are set in the site's auth config.`,
		},
		{
			type: "context",
			text: `Identity provider (OIDC): when enabled, discovery is at ${str(saved[SETTINGS_KEYS.baseUrl]).replace(/\/+$/, "") || "https://<your-site>"}/api/auth/.well-known/openid-configuration and the OAuth endpoints under /api/auth/oauth2/*. Register client redirect URIs from the account 'OAuth clients' tab. Leaving the "Better Auth secret" blank (Worker secret) is strongly recommended here — it signs the ID tokens.`,
		},
		// Retention guidance — the number_input field has no description slot, so
		// the compliance context lives here. Only shown when the field is (i.e.
		// when audit logging is on), so it never dangles without its field.
		...(flagValue(saved, SETTINGS_KEYS.auditLogEnabled)
			? [
					{
						type: "context",
						text: "Audit log retention: entries older than this many days are deleted in the background off auth traffic. 0 = keep forever. Default 365 (PCI DSS baseline). Raise for HIPAA (6y ≈ 2190) or SOX (7y ≈ 2555); verify against your own compliance needs.",
					},
				]
			: []),
	];

	// --- Status hints: flag a toggle that's ON but inert (missing deps) -------
	// A feature can be enabled yet do nothing because a prerequisite is missing
	// (billing needs Stripe keys + plan price ids; teams need orgs). The toggle
	// shows ON but the feature stays off, which is confusing. Surface the gap.
	const statusWarnings: string[] = [];
	if (flagValue(saved, SETTINGS_KEYS.billingEnabled) && !hasVal(saved[SETTINGS_KEYS.stripeSecretKey])) {
		statusWarnings.push(
			"Billing is enabled but no Stripe secret key is set (here or via STRIPE_SECRET_KEY) — billing stays inactive until it is, plus a webhook secret and at least one plan price id.",
		);
	}
	if (flagValue(saved, SETTINGS_KEYS.teamsEnabled) && !flagValue(saved, SETTINGS_KEYS.orgEnabled)) {
		statusWarnings.push(
			"Organization teams is enabled but organizations is off — teams has no effect until you also enable organizations.",
		);
	}
	if (flagValue(saved, SETTINGS_KEYS.genericOAuthEnabled)) {
		statusWarnings.push(
			"Extra OAuth / OIDC providers is enabled — it does nothing until the GENERIC_OAUTH_CONFIG Worker env var contains at least one provider (a JSON array with providerId + clientId).",
		);
	}

	for (const text of statusWarnings) {
		blocks.push({ type: "banner", title: "Heads up", description: text, variant: "warning" });
	}

	// Bridge to the OTHER half of this plugin's UI: Better Auth UI (sign-in,
	// account settings, admin user list, org management) is a completely
	// separate surface from this EmDash admin page — different auth system,
	// different look, no shared nav between the two. Without this, an admin
	// configuring things here has no indication those pages even exist.
	// A banner explains the split, then an `actions` block gives real clickable
	// links (Block Kit `link` elements, external target) — the Better Auth UI
	// user menu already links back here, so this closes the loop both ways.
	blocks.push({
		type: "banner",
		title: "The other half of this UI",
		description: flagValue(saved, SETTINGS_KEYS.operatorAdminInEmdashAdmin)
			? "Sign-in, account settings, and org management stay on the public site. Operator tools (user management, audit log) open only from the links below under /_emdash/better-auth/… — not from the public /account menu."
			: "Sign-in/sign-up, each user's own account settings, and (when enabled) the admin user list, org management, and OAuth client manager live on separate Better Auth UI pages, not here. Open them below; their user menu links back to this admin area.",
		variant: "default",
	});
	// Absolute targets so the links work regardless of where this admin page is
	// mounted. Use the saved canonical base URL; if none is set yet, fall back to
	// root-relative paths (still valid, just same-origin).
	const uiBase = str(saved[SETTINGS_KEYS.baseUrl]).replace(/\/+$/, "");
	const operatorConsole = flagValue(saved, SETTINGS_KEYS.operatorAdminInEmdashAdmin);
	const opPaths = operatorPathsFor(operatorConsole);
	const uiLink = (linkPath: string, label: string) => ({
		type: "link" as const,
		label,
		target: { kind: "external" as const, url: `${uiBase}${linkPath}` },
		appearance: "secondary" as const,
	});
	blocks.push({
		type: "actions",
		elements: [
			uiLink("/account", "My account"),
			uiLink("/auth/sign-in", "Sign-in page"),
			// These only resolve when their feature is on (the routes 404
			// otherwise), so only offer them then.
			...(flagValue(saved, SETTINGS_KEYS.adminEnabled)
				? [uiLink(operatorConsole ? opPaths.adminUsersView : "/admin", "Manage users")]
				: []),
			...(flagValue(saved, SETTINGS_KEYS.orgEnabled) ? [uiLink("/organization", "Organization")] : []),
			...(flagValue(saved, SETTINGS_KEYS.auditLogEnabled)
				? [uiLink(operatorConsole ? opPaths.auditLogView : "/audit-log", "Audit log")]
				: []),
		],
	});

	// --- Social sign-in providers (one stacked section each) ------------------
	// Callback/redirect URLs are built from the canonical base URL. If none is
	// saved yet, show a {your-site} placeholder so the operator still sees the
	// shape of the URL to register with the provider.
	const baseForCallback = str(saved[SETTINGS_KEYS.baseUrl]).replace(/\/+$/, "");
	const callbackBase = baseForCallback || "https://<your-site>";

	blocks.push({ type: "divider" });
	blocks.push({ type: "header", text: "Social sign-in" });
	blocks.push({
		type: "banner",
		title: "How social sign-in works",
		description:
			"Each provider turns on only when BOTH its client ID and secret are set (here, or via the matching env vars). Register the callback URL shown on each card in that provider's developer console.",
		variant: "default",
	});

	for (const provider of SOCIAL_PROVIDERS) {
		const idKey = providerClientIdKey(provider.id);
		const secretKey = providerClientSecretKey(provider.id);
		const callbackUrl = `${callbackBase}/api/auth/callback/${provider.id}`;
		const enabled = hasVal(saved[idKey]) && hasVal(saved[secretKey]);
		// Per-provider unlock toggle. Each card's credential inputs are hidden by
		// default (condition on this), so you can't fat-finger a secret into the
		// wrong provider's box and autofill can't clobber a configured provider.
		// Shared with the save path so the UI gate and server gate stay in sync.
		const editKey = editSocialFlag(provider.id);

		blocks.push({ type: "divider" });
		// A banner acts as a titled card grouping each provider, with its stored
		// state read-only so you see what's set without an exposed input.
		blocks.push({
			type: "banner",
			title: `${provider.label}${enabled ? " · enabled" : " · not configured"}`,
			description:
				`Client ID: ${hasVal(saved[idKey]) ? str(saved[idKey]) : "— not set —"}\n` +
				`Client secret: ${hasVal(saved[secretKey]) ? "•••••••• (stored)" : "— not set —"}\n` +
				`Authorized redirect URI (register this in the ${provider.label} console):\n${callbackUrl}`,
			variant: "default",
		});
		blocks.push({
			type: "form",
			block_id: `social-${provider.id}`,
			fields: [
				{
					type: "toggle",
					action_id: editKey,
					label: `🔓 Edit ${provider.label} credentials`,
					initial_value: false,
				},
				{
					type: "text_input",
					action_id: idKey,
					label: `${provider.label} client ID`,
					initial_value: str(saved[idKey]),
					condition: cond(editKey),
				},
				{
					type: "secret_input",
					action_id: secretKey,
					label: `${provider.label} client secret (blank keeps the stored one)`,
					has_value: hasVal(saved[secretKey]),
					condition: cond(editKey),
				},
			],
			submit: {
				label: `Save ${provider.label}`,
				action_id: socialSaveActionId(provider.id),
			},
		});
	}

	return toast ? { blocks, toast } : { blocks };
}

/** Collections that have a URL pattern and no `access` field get one. Returns the collection slugs changed. */
async function addAccessField(): Promise<string[]> {
	const registry = new SchemaRegistry(await getDb());
	const added: string[] = [];
	for (const collection of await registry.listCollections()) {
		if (!collection.urlPattern && collection.routable === false) continue;
		if (await registry.getField(collection.slug, "access")) continue;
		await registry.createField(collection.slug, {
			slug: "access",
			label: "Who can read this",
			type: "select",
			validation: { options: ["public", "members", "premium"] },
			defaultValue: "public",
		} as never);
		added.push(collection.slug);
	}
	if (added.length) invalidateSchemaObjectCache();
	return added;
}
/**
 * Native-format factory. EmDash calls this and expects a `ResolvedPlugin`.
 * Declares the sidebar admin page and the interaction handler backing it.
 */
export function createPlugin() {
	return definePlugin({
		id: SETTINGS_PLUGIN_ID,
		version: SETTINGS_PLUGIN_VERSION,
		admin: {
			pages: [{ path: SETTINGS_ADMIN_PAGE_PATH, label: "Better Auth", icon: "shield" }],
		},
		hooks: {
			"page:fragments": accountMenuPageFragmentHandler,
		},
		routes: {
			admin: {
				// ADMIN-ONLY GATE. This handler reads and writes the Better Auth
				// secret + OAuth client credentials, so it must never be reachable
				// by lower-privilege roles (subscriber/contributor/author/editor).
				//
				// EmDash gates a private plugin route at the API layer: the
				// `/_emdash/api/plugins/<id>/admin` catch-all runs
				// `requirePerm(user, route.permission ?? "plugins:manage")` before
				// this handler. `plugins:manage` = Role.ADMIN (50), so non-admins
				// get 403 and can neither read nor change these values. (The admin
				// *page shell* is only login-gated, but nothing sensitive happens
				// there — all reads/writes go through this guarded route.)
				//
				// We set `permission` EXPLICITLY rather than relying on the default
				// so the admin-only intent is self-documenting and survives any
				// future change to EmDash's default. Do NOT add `public: true` or
				// lower this permission, and do NOT move credential logic into an
				// SSR page render — either would bypass the RBAC gate.
				permission: "plugins:manage",
				handler: async (routeCtx: {
					input?: AdminInteraction;
					kv: import("emdash").KVAccess;
				}): Promise<AdminPage> => {
					const interaction: AdminInteraction = routeCtx.input ?? {
						type: "page_load",
						// path echoed for parity with emdash-smtp; unused (single page).
					};

					// Any of our forms submitting persists via writeKvSettings, which
					// only touches the keys present in `values` (each form sends its
					// own subset), so a per-provider save doesn't disturb the others.
					const isCoreSave =
						interaction.type === "form_submit" &&
						interaction.action_id === SAVE_ACTION_ID;
					const isSocialSave =
						interaction.type === "form_submit" &&
						typeof interaction.action_id === "string" &&
						interaction.action_id.startsWith("save_social:");

					if (isCoreSave || isSocialSave) {
						const values = { ...interaction.values };
						if (isCoreSave && SETTINGS_KEYS.twoFactorEnabled in values) {
							const enabled = flagValue(values, SETTINGS_KEYS.twoFactorEnabled);
							const requireAdmins = values[REQUIRE_ADMIN_TWO_FACTOR_FIELD] === true;
							values[SETTINGS_KEYS.twoFactorPolicy] = enabled
								? (requireAdmins ? "required-admins" : "optional")
								: "off";
						}
						const rejected = await writeKvSettings(routeCtx.kv, values);
						const saved = await readKvSettings(routeCtx.kv);
						if (rejected.length > 0) {
							return buildSettingsPage(saved, {
								message: `Not saved, invalid value: ${rejected.join(", ")}. Accent must be a hex or rgb()/hsl()/oklch() colour; the site URL and sign-in image URL must start with http(s)://.`,
								type: "error",
							});
						}
						const label = isSocialSave
							? `${interaction.action_id!.split(":")[1]} settings saved.`
							: "Settings saved.";
						return buildSettingsPage(saved, { message: label, type: "success" });
					}

					if (interaction.type === "form_submit" && interaction.action_id === ADD_ACCESS_FIELD_ACTION_ID) {
						const saved = await readKvSettings(routeCtx.kv);
						try {
							const added = await addAccessField();
							return buildSettingsPage(saved, {
								message: added.length ? `Access field added to: ${added.join(", ")}.` : "Every content type that has pages already has the Access field.",
								type: "success",
							});
						} catch (error) {
							return buildSettingsPage(saved, { message: `Could not add the field: ${error instanceof Error ? error.message : "unknown error"}`, type: "error" });
						}
					}
					// page_load (and any other interaction) -> render current state.
					const saved = await readKvSettings(routeCtx.kv);
					return buildSettingsPage(saved);
				},
			},
		},
	});
}

export default createPlugin;
