/**
 * Resolve organization UI props (role labels) for account pages using the same
 * registered profile factory as the auth route.
 */
import { withEmDashRuntime } from "emdash/middleware";
import { getAuthProviderStorage } from "emdash/api/route-utils";
import type { BetterAuthStorage } from "./emdash-adapter.js";
import { BETTER_AUTH_STORAGE_CONFIG, PROVIDER_ID } from "./index.js";
import profileFactory from "emdash-better-auth/organization-profile";
import { invokeOrganizationProfile } from "./organization-profile.js";
import { resolveAuthBaseURL } from "./route.js";

export async function organizationRoleLabelsForRequest(
	request: Request,
	site: URL | undefined,
): Promise<Record<string, string> | undefined> {
	if (!profileFactory) return undefined;
	return await withEmDashRuntime(async (runtime) => {
		const storage = getAuthProviderStorage(
			runtime.db,
			PROVIDER_ID,
			BETTER_AUTH_STORAGE_CONFIG,
		) as unknown as BetterAuthStorage;
		const profile = await invokeOrganizationProfile(profileFactory, {
			storage,
			db: runtime.db,
			email: runtime.email || null,
			baseURL: resolveAuthBaseURL(request, site),
		});
		return profile?.roleLabels;
	});
}
