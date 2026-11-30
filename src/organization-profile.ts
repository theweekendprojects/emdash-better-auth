/**
 * Product-specific Better Auth organization configuration without patching this package.
 *
 * Sites register a factory when calling `betterAuthProvider({ organizationProfile })`.
 * The factory runs per auth request with EmDash runtime context and returns extra
 * `organization()` plugin options plus optional UI role labels.
 */
import type { Kysely } from "kysely";

import type { EmailPipeline } from "./auth.js";
import type { BetterAuthStorage } from "./emdash-adapter.js";

export type OrganizationProfileContext = {
	storage: BetterAuthStorage;
	db: Kysely<{ users: Record<string, unknown> }>;
	email: EmailPipeline | null;
	baseURL: string;
};

/** Returned config is spread into Better Auth's `organization()` plugin. */
export type OrganizationProfileResult = {
	organizationConfig?: Record<string, unknown>;
	roleLabels?: Record<string, string>;
};

export type OrganizationProfileFactory = (
	ctx: OrganizationProfileContext,
) => OrganizationProfileResult | void | Promise<OrganizationProfileResult | void>;

let registeredOrganizationProfile: OrganizationProfileFactory | undefined;

/** Set when the site registers `betterAuthProvider({ organizationProfile })`. */
export function setOrganizationProfileFactory(
	factory: OrganizationProfileFactory | undefined,
): void {
	registeredOrganizationProfile = factory;
}

export function getOrganizationProfileFactory(): OrganizationProfileFactory | undefined {
	return registeredOrganizationProfile;
}

/** Shared helper for auth routes and account UI. */
export async function invokeOrganizationProfile(
	ctx: OrganizationProfileContext,
): Promise<OrganizationProfileResult | undefined> {
	const factory = getOrganizationProfileFactory();
	if (!factory) return undefined;
	const result = await factory(ctx);
	return result ?? undefined;
}