import { APIError } from "better-auth/api";
import { twoFactor } from "better-auth/plugins";
import { sql, type QueryExecutorProvider } from "kysely";

const ADMIN_ROLE = 50;

type AuthUser = { id: string; role?: unknown };
type UserDatabase = QueryExecutorProvider;

export async function isTwoFactorAdministrator(db: UserDatabase, user: AuthUser): Promise<boolean> {
	if (typeof user.role === "string" && user.role.split(",").some((role) => role.trim() === "admin")) {
		return true;
	}
	const result = await sql<{ role: number }>`select role from users where id = ${user.id}`.execute(db);
	const row = result.rows[0];
	if (!row) throw new Error("Administrator policy could not resolve the signed-in user");
	return row.role >= ADMIN_ROLE;
}

/**
 * Extend Better Auth's pending sign-in flow to administrators who establish
 * a session without a password. Reuse its challenge lifetime, attempt limit,
 * account lockout, and single-use recovery endpoints.
 */
export function adminTwoFactor(db: UserDatabase) {
	const plugin = twoFactor({ allowPasswordless: true, trustDeviceMaxAge: 0 });
	return {
		...plugin,
		hooks: {
			...plugin.hooks,
			after: plugin.hooks.after.map(({ matcher, handler }) => {
				type HookContext = Parameters<typeof matcher>[0];
				// The dispatcher consumes an envelope containing the value and headers.
				// These are omitted from the public middleware call signature.
				const run = handler as unknown as (context: HookContext) =>
					Promise<{ headers: Headers; response?: unknown }>;
				const wrapped = async (context: HookContext) => {
					if (matcher(context)) return run(context);
					const user = context.context.newSession?.user;
					if (!user?.twoFactorEnabled || !(await isTwoFactorAdministrator(db, user))) {
						return { headers: new Headers(), response: undefined };
					}
					const result = await run(context);
					if (context.request?.method === "GET" && !context.context.newSession) {
						const target = new URL("/auth/two-factor", context.request.url);
						const previousLocation = context.context.responseHeaders?.get("Location");
						if (previousLocation) {
							const destination = new URL(previousLocation, context.request.url);
							if (destination.origin === target.origin) {
								target.searchParams.set("redirect", destination.href);
							}
						}
						result.headers.set("Location", target.pathname + target.search);
						return { ...result, response: new APIError("FOUND", undefined, result.headers) };
					}
					return result;
				};
				return {
					matcher: (context: Parameters<typeof matcher>[0]) =>
						matcher(context) ||
						(Boolean(context.context.newSession) &&
							!context.path?.startsWith("/two-factor/") &&
							context.path !== "/multi-session/set-active"),
					handler: wrapped as unknown as typeof handler,
				};
			}),
		},
	};
}
