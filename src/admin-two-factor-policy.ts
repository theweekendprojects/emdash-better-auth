export function adminSessionDecision(required: boolean, enrolled: boolean, verified: boolean, path: string) {
	if (!required) return "bridge";
	if (!enrolled) return "enroll";
	if (path === "/api/auth/two-factor/verify-totp" || path === "/api/auth/two-factor/verify-backup-code") {
		return "mark-and-bridge";
	}
	return verified ? "bridge" : "deny";
}

export function allowsAdminTwoFactorAction(needsEnrollment: boolean, verified: boolean, path: string | undefined) {
	if (path === "/two-factor/disable") return false;
	return verified || (needsEnrollment && (path === "/two-factor/enable" || path === "/two-factor/verify-totp"));
}
