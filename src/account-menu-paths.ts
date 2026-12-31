/** Auth surfaces already include their own navigation. */
const SKIP_PREFIXES = [
	"/_emdash", "/auth", "/account", "/api/auth", "/login", "/signup",
	"/admin", "/organization", "/audit-log",
];

export function shouldSkipPath(pathname: string): boolean {
	return SKIP_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}
