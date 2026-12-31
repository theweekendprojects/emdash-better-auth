/**
 * Product-specific Better Auth organization configuration without patching this package.
 *
 * Sites register a factory module with `betterAuthOrganizationProfile()`.
 * The factory runs per auth request with EmDash runtime context and returns extra
 * `organization()` plugin options plus optional UI role labels.
 */
import type { EmDashRuntime } from "emdash/middleware";

import type { EmailPipeline } from "./auth.js";
import type { BetterAuthStorage } from "./emdash-adapter.js";

export type OrganizationProfileContext = {
	storage: BetterAuthStorage;
	db: EmDashRuntime["db"];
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

/** Shared helper for auth routes and account UI. */
export async function invokeOrganizationProfile(
	factory: OrganizationProfileFactory | undefined,
	ctx: OrganizationProfileContext,
): Promise<OrganizationProfileResult | undefined> {
	if (!factory) return undefined;
	const result = await factory(ctx);
	return result ?? undefined;
}
