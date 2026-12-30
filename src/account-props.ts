/**
 * Props for the account island, shared by every page that renders it
 * (/account/*, /admin, /audit-log, /organization). One island means one sidebar
 * and one set of Better Auth UI plugins on every page.
 */
import { getSiteSettings } from "emdash";
import { organizationRoleLabelsForRequest } from "./organization-ui.js";
import {
	accentColor,
	adminEnabled,
	operatorAdminInEmdashAdmin,
	apiKeyEnabled,
	auditLogEnabled,
	billingEnabled,
	configuredSocialProviders,
	contentAccessEnabled,
	deleteAccountEnabled,
	emailOtpEnabled,
	multiSessionEnabled,
	oidcProviderEnabled,
	orgEnabled,
	passkeyEnabled,
	planPriceIds,
	teamsEnabled,
	twoFactorSettings,
	usernameEnabled,
} from "./providers.ts";
import { operatorPathsFor } from "./operator-console.ts";

/** EmDash ADMIN role level (numeric RBAC: SUBSCRIBER=10 … ADMIN=50). */
export const ROLE_ADMIN = 50;
/** CONTRIBUTOR and above write content in the EmDash editor; they get the dashboard, the editor link and developer pages. */
export const ROLE_STAFF = 20;

export type AccountPropsExtras = {
	organizationRoleLabels?: Record<string, string>;
};

/** Account island props including organization role labels from a registered profile. */
export async function accountPropsForPage(
	request: Request,
	site: URL | undefined,
	role: number | undefined,
) {
	const organizationRoleLabels = await organizationRoleLabelsForRequest(request, site);
	return accountProps(role, { organizationRoleLabels });
}

export async function accountProps(role: number | undefined, extras?: AccountPropsExtras) {
	// Every flag is its own settings read; run them together instead of one after another.
	const [siteSettings, accent, billing, social, twoFactor, username, org, teams, apiKey, passkey, oidc, audit, emailOtp, multiSession, admin, operatorConsole, deleteAccount, contentAccess] =
		await Promise.all([
			getSiteSettings().catch(() => null),
			accentColor(),
			billingEnabled(),
			configuredSocialProviders(),
			twoFactorSettings(),
			usernameEnabled(),
			orgEnabled(),
			teamsEnabled(),
			apiKeyEnabled(),
			passkeyEnabled(),
			oidcProviderEnabled(),
			auditLogEnabled(),
			emailOtpEnabled(),
			multiSessionEnabled(),
			adminEnabled(),
			operatorAdminInEmdashAdmin(),
			deleteAccountEnabled(),
			contentAccessEnabled(),
		]);
	return {
		accent,
		props: {
			siteName: siteSettings?.title || "Account",
			tagline: siteSettings?.tagline ?? "",
			logoUrl: siteSettings?.logo?.url ?? null,
			socialProviders: social,
			twoFactorEnabled: twoFactor.twoFactorEnabled,
			twoFactorEmailOtpEnabled: twoFactor.twoFactorEmailOtpEnabled &&
				(twoFactor.twoFactorPolicy !== "required-admins" || (role ?? 0) < ROLE_ADMIN),
			usernameEnabled: username,
			orgEnabled: org,
			teamsEnabled: teams,
			organizationRoleLabels: extras?.organizationRoleLabels,
			apiKeyEnabled: apiKey,
			passkeyEnabled: passkey,
			billingEnabled: billing,
			oidcProviderEnabled: oidc,
			auditLogEnabled: audit,
			emailOtpEnabled: emailOtp,
			multiSessionEnabled: multiSession,
			planPriceIds: billing ? planPriceIds() : {},
			role: role ?? 0,
			isEmdashAdmin: (role ?? 0) >= ROLE_ADMIN,
			adminEnabled: admin,
			operatorAdminInEmdashAdmin: operatorConsole,
			operatorPaths: operatorPathsFor(operatorConsole),
			deleteAccountEnabled: deleteAccount,
			contentAccessEnabled: contentAccess,
		},
	};
}
