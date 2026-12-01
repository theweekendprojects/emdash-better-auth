import cloudflare from "@astrojs/cloudflare";
import react from "@astrojs/react";
import { d1, r2 } from "@emdash-cms/cloudflare";
import { defineConfig } from "astro/config";
import { betterAuthAccess } from "emdash-better-auth/access-integration";
import { betterAuthProvider, betterAuthSettingsPlugin } from "emdash-better-auth";
import emdash from "emdash/astro";

export default defineConfig({
	output: "server",
	adapter: cloudflare(),
	integrations: [
		react(),
		emdash({
			database: d1({ binding: "DB", session: "auto", coalesce: true }),
			storage: r2({ binding: "MEDIA" }),
			authProviders: [betterAuthProvider()],
			plugins: [betterAuthSettingsPlugin()],
		}),
		betterAuthAccess(),
	],
});
