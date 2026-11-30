/**
 * Register extra Better Auth server plugins and plugin-storage model routes (#22).
 *
 * Sites declare additional storage collections on the auth provider descriptor
 * (build time) and pass plugins/model routes via `betterAuthProvider({ serverExtension })`.
 * The adapter routes unknown Better Auth models to the declared collections without migrations.
 */
import type { Kysely } from "kysely";
import type { PluginStorageConfig } from "emdash";

import type { EmailPipeline } from "./auth.js";
import type { BetterAuthStorage } from "./emdash-adapter.js";
import { BETTER_AUTH_STORAGE_CONFIG } from "./index.js";

export type BetterAuthServerExtensionContext = {
	storage: BetterAuthStorage;
	db: Kysely<{ users: Record<string, unknown> }>;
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
	plugins?: readonly unknown[];
	/** Extra plugin-storage collections (merged into `AuthProviderDescriptor.storage`). */
	storageCollections?: Record<string, { indexes?: readonly string[] }>;
	/** Maps Better Auth model names to plugin-storage collections. */
	modelRoutes?: readonly BetterAuthModelRoute[];
};

export type BetterAuthServerExtensionFactory = (
	ctx: BetterAuthServerExtensionContext,
) => BetterAuthServerExtension | void | Promise<BetterAuthServerExtension | void>;

let registeredStatic: BetterAuthServerExtension | undefined;
let registeredFactory: BetterAuthServerExtensionFactory | undefined;

export function setBetterAuthServerExtension(options?: {
	static?: BetterAuthServerExtension;
	factory?: BetterAuthServerExtensionFactory;
}): void {
	registeredStatic = options?.static;
	registeredFactory = options?.factory;
}

export function mergeAuthProviderStorage(
	base: typeof BETTER_AUTH_STORAGE_CONFIG,
	extra?: Record<string, { indexes?: readonly string[] }>,
): typeof BETTER_AUTH_STORAGE_CONFIG {
	if (!extra || Object.keys(extra).length === 0) return base;
	return { ...base, ...extra } as typeof BETTER_AUTH_STORAGE_CONFIG;
}

export function getRegisteredServerExtensionStorage():
	| Record<string, { indexes?: readonly string[] }>
	| undefined {
	return registeredStatic?.storageCollections;
}

function mergeExtensions(
	staticPart: BetterAuthServerExtension | undefined,
	dynamic: BetterAuthServerExtension | undefined,
): BetterAuthServerExtension {
	const plugins = [...(staticPart?.plugins ?? []), ...(dynamic?.plugins ?? [])];
	const modelRoutes = [...(staticPart?.modelRoutes ?? []), ...(dynamic?.modelRoutes ?? [])];
	return { plugins, modelRoutes };
}

/** Resolved extension for the current auth request (static + factory). */
export async function resolveServerExtension(
	ctx: BetterAuthServerExtensionContext,
): Promise<BetterAuthServerExtension> {
	const dynamic = registeredFactory ? await registeredFactory(ctx) : undefined;
	return mergeExtensions(registeredStatic, dynamic ?? undefined);
}