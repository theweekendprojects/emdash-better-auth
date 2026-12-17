/**
 * Register extra Better Auth server plugins and plugin-storage model routes (#22).
 *
 * Sites declare additional storage collections on the auth provider descriptor
 * (build time) and supply plugins/model routes through a runtime module.
 * The adapter routes unknown Better Auth models to the declared collections without migrations.
 */
import type { BetterAuthPlugin } from "better-auth";
import type { EmDashRuntime } from "emdash/middleware";

import type { EmailPipeline } from "./auth.js";
import type { BetterAuthStorage } from "./emdash-adapter.js";
import type { BETTER_AUTH_STORAGE_CONFIG } from "./index.js";

export type BetterAuthServerExtensionContext = {
	storage: BetterAuthStorage;
	db: EmDashRuntime["db"];
	email: EmailPipeline | null;
	baseURL: string;
};

export type BetterAuthModelRoute = {
	/** Better Auth adapter model name (e.g. a plugin's table name). */
	model: string;
	/** Collection key in the auth provider's plugin storage config. */
	collection: keyof typeof BETTER_AUTH_STORAGE_CONFIG | (string & {});
	/** Indexed fields for adapter pushdown (must be a subset of collection indexes). */
	indexes?: readonly string[];
};

export type BetterAuthServerExtension = {
	/** Appended to the built-in Better Auth plugin list in `createBetterAuth`. */
	plugins?: readonly BetterAuthPlugin[];
	/** Extra plugin-storage collections (merged into `AuthProviderDescriptor.storage`). */
	storageCollections?: Record<string, { indexes?: readonly string[] }>;
	/** Maps Better Auth model names to plugin-storage collections. */
	modelRoutes?: readonly BetterAuthModelRoute[];
};

export type BetterAuthServerExtensionFactory = (
	ctx: BetterAuthServerExtensionContext,
) => BetterAuthServerExtension | void | Promise<BetterAuthServerExtension | void>;

export function mergeAuthProviderStorage(
	base: typeof BETTER_AUTH_STORAGE_CONFIG,
	extra?: Record<string, { indexes?: readonly string[] }>,
): typeof BETTER_AUTH_STORAGE_CONFIG {
	if (!extra || Object.keys(extra).length === 0) return base;
	return { ...base, ...extra } as typeof BETTER_AUTH_STORAGE_CONFIG;
}

/** Resolve an extension object or factory for the current auth request. */
export async function resolveServerExtension(
	configured: BetterAuthServerExtension | BetterAuthServerExtensionFactory | undefined,
	ctx: BetterAuthServerExtensionContext,
): Promise<BetterAuthServerExtension> {
	const extension = typeof configured === "function" ? await configured(ctx) : configured;
	return { plugins: [...(extension?.plugins ?? [])], modelRoutes: [...(extension?.modelRoutes ?? [])] };
}
