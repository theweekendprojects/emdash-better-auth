/**
 * Vite plugin that lets a site add Better Auth UI plugins (settings tabs,
 * avatar-menu items) to every view this package renders.
 *
 * ```ts
 * // astro.config.mjs
 * import { betterAuthUi } from "emdash-better-auth/vite";
 * export default defineConfig({
 *   vite: { plugins: [betterAuthUi({ plugins: "./src/better-auth-ui.ts" })] },
 * });
 * ```
 *
 * `./src/better-auth-ui.ts` default-exports an array of Better Auth UI plugins.
 * Sites that do not use this keep the empty default list, with no change.
 */
import { resolve } from "node:path";
import type { Plugin } from "vite";
import { patchAdminRoles, patchOrgProfile } from "./ui-patches.ts";

export interface BetterAuthUiOptions {
	/** Module whose default export is an array of Better Auth UI plugins. Path (relative to the project root) or package specifier. */
	plugins: string;
}

/** Include a site's server extension module in the Worker bundle. */
export function betterAuthServerExtension(module: string): Plugin {
	const target = /^\.{0,2}\//.test(module) ? resolve(process.cwd(), module) : module;
	return {
		name: "emdash-better-auth:server-extension",
		config: () => ({
			resolve: { alias: [{ find: /^emdash-better-auth\/server-extension$/, replacement: target }] },
		}),
	};
}

/** Include a site's organization profile factory in the server bundle. */
export function betterAuthOrganizationProfile(module: string): Plugin {
	const target = /^\.{0,2}\//.test(module) ? resolve(process.cwd(), module) : module;
	return {
		name: "emdash-better-auth:organization-profile",
		config: () => ({
			resolve: { alias: [{ find: /^emdash-better-auth\/organization-profile$/, replacement: target }] },
		}),
	};
}

export function betterAuthUi(options: BetterAuthUiOptions): Plugin {
	const target = /^\.{0,2}\//.test(options.plugins) ? resolve(process.cwd(), options.plugins) : options.plugins;
	return {
		name: "emdash-better-auth:ui-plugins",
		enforce: "pre",
		config: () => ({
			resolve: { alias: [{ find: /^emdash-better-auth\/ui-plugins$/, replacement: target }] },
		}),
		// See ui-patches.ts: fixes the blank organization profile form and the admin Roles default.
		transform(code, id) {
			if (/@better-auth-ui[\\/]heroui[\\/]dist[\\/]admin-[\w-]+\.js$/.test(id)) {
				return patchAdminRoles(code);
			}
			if (!/@better-auth-ui[\\/]heroui[\\/]dist[\\/]organization-switcher/.test(id)) return null;
			const out = patchOrgProfile(code);
			if (out === null) this.warn("emdash-better-auth: organization profile patch no longer matches (upstream changed?)");
			return out;
		},
	};
}
