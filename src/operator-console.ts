/**
 * EmDash-scoped URLs for Better Auth operator UI (user management + audit log).
 * When {@link SETTINGS_KEYS.operatorAdminInEmdashAdmin} is on, public `/admin` and
 * `/audit-log` routes are disabled and operators use these paths instead.
 */

export const OPERATOR_ADMIN_USERS_PATH = "/_emdash/better-auth/users";
export const OPERATOR_ADMIN_USERS_VIEW = `${OPERATOR_ADMIN_USERS_PATH}/users`;
export const OPERATOR_AUDIT_LOG_PATH = "/_emdash/better-auth/audit-log";
export const OPERATOR_AUDIT_LOG_VIEW = `${OPERATOR_AUDIT_LOG_PATH}/log`;

export interface OperatorPaths {
	/** Base path for the admin user-management shell (Better Auth `basePaths.admin`). */
	adminRoot: string;
	/** Default admin view (`…/users`). */
	adminUsersView: string;
	/** Base path for the audit-log shell. */
	auditRoot: string;
	/** Default audit view (`…/log`). */
	auditLogView: string;
	/** “Back” target from the audit header when admin plugin is on. */
	backToAdmin: string;
}

/** Path map for public-site operator UI (legacy default). */
export function publicOperatorPaths(): OperatorPaths {
	return {
		adminRoot: "/admin",
		adminUsersView: "/admin/users",
		auditRoot: "/audit-log",
		auditLogView: "/audit-log/log",
		backToAdmin: "/admin",
	};
}

/** Path map when operator UI is only mounted under `/_emdash/better-auth/…`. */
export function emdashOperatorPaths(): OperatorPaths {
	return {
		adminRoot: OPERATOR_ADMIN_USERS_PATH,
		adminUsersView: OPERATOR_ADMIN_USERS_VIEW,
		auditRoot: OPERATOR_AUDIT_LOG_PATH,
		auditLogView: OPERATOR_AUDIT_LOG_VIEW,
		backToAdmin: OPERATOR_ADMIN_USERS_PATH,
	};
}

export function operatorPathsFor(consoleMode: boolean): OperatorPaths {
	return consoleMode ? emdashOperatorPaths() : publicOperatorPaths();
}

/** Visibility of operator controls on public pages and console pages. */
export function operatorVisibility(consoleMode: boolean, section: "account" | "organization" | "admin" | "audit", isAdmin: boolean, auditEnabled: boolean) {
	return {
		administration: isAdmin && (!consoleMode || section === "admin" || section === "audit"),
		accountUsersLink: !consoleMode,
		homeUsers: isAdmin && !consoleMode,
		homeAudit: auditEnabled && !consoleMode,
	};
}
