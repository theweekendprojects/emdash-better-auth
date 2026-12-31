import { strict as assert } from "node:assert";
import { invokeOrganizationProfile, type OrganizationProfileContext } from "../src/organization-profile.ts";
import { buildOrganizationPluginOptions } from "../src/organization-options.ts";

const context = { baseURL: "https://example.com", storage: {}, db: {}, email: null } as OrganizationProfileContext;
assert.equal(await invokeOrganizationProfile(undefined, context), undefined);
const profile = await invokeOrganizationProfile(async (received) => {
	assert.equal(received, context);
	return { organizationConfig: { allowUserToCreateOrganization: false }, roleLabels: { owner: "Owner" } };
}, context);
assert.equal(profile?.roleLabels?.owner, "Owner");
assert.equal(buildOrganizationPluginOptions({ baseURL: context.baseURL, organizationPluginConfig: profile?.organizationConfig, organizationProfileRegistered: true }, null).allowUserToCreateOrganization, false);
console.log("organization-profile self-check: all cases passed");
