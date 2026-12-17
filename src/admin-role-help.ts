/** Only a definitive permission denial should show role-recovery guidance. */
export function shouldShowAdminRoleHelp(enabled: boolean, signedIn: boolean, result: { success?: boolean } | null | undefined, error: unknown): boolean {
	return enabled && signedIn && !error && result?.success === false;
}
