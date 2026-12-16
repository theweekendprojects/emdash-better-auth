import { betterAuthProvider, betterAuthSettingsPlugin } from "emdash-better-auth";
import { betterAuthAccess } from "emdash-better-auth/access-integration";

// Keep the package's public integration APIs in Astro's consumer type-check.
export const pluginIntegrations = {
	authProvider: betterAuthProvider(),
	settingsPlugin: betterAuthSettingsPlugin(),
	access: betterAuthAccess(),
};
