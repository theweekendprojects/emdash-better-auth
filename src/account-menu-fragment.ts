/**
 * Opt-in `page:fragments` account / sign-in control for public site pages (#9).
 *
 * Fragment handlers do not receive the logged-in user; the inline script calls
 * `/api/auth/get-session` client-side after paint.
 */
import type { PageFragmentEvent, PageFragmentHandler, PluginContext } from "emdash";
import { getPluginSettings } from "emdash";

import { SETTINGS_DEFAULTS, SETTINGS_KEYS, SETTINGS_PLUGIN_ID, flagValue } from "./settings.js";

/** Auth surfaces already include their own nav — skip to avoid duplicate controls. */
const SKIP_PREFIXES = [
	"/_emdash",
	"/auth",
	"/account",
	"/api/auth",
	"/login",
	"/signup",
	"/admin",
	"/organization",
	"/audit-log",
];

const FRAGMENT_KEY = "better-auth:account-menu";

const FRAGMENT_HTML = `<div id="emdash-ba-account-menu" hidden>
  <a class="emdash-ba-account-menu__link" href="/auth/sign-in">…</a>
</div>`;

const FRAGMENT_STYLES = `#emdash-ba-account-menu{position:fixed;right:1rem;bottom:1rem;z-index:40;font-family:system-ui,sans-serif;font-size:0.875rem;line-height:1.25}
.emdash-ba-account-menu__link{display:inline-block;padding:0.4rem 0.75rem;border:1px solid #ccc;border-radius:999px;background:#fff;color:#111;text-decoration:none;box-shadow:0 1px 4px rgba(0,0,0,.08)}
:root.dark #emdash-ba-account-menu .emdash-ba-account-menu__link{background:#1a1a1a;color:#f5f5f5;border-color:#444}`;

const FRAGMENT_SCRIPT = `(function(){var root=document.getElementById("emdash-ba-account-menu");if(!root)return;var a=root.querySelector("a");if(!a)return;function show(href,label){a.href=href;a.textContent=label;root.hidden=false}fetch("/api/auth/get-session",{credentials:"include"}).then(function(r){return r.json()}).then(function(d){if(d&&d.user)show("/account","Account");else show("/auth/sign-in","Sign in")}).catch(function(){show("/auth/sign-in","Sign in")})})();`;

function shouldSkipPath(pathname: string): boolean {
	return SKIP_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}

async function accountMenuEnabled(): Promise<boolean> {
	try {
		const saved = await getPluginSettings(SETTINGS_PLUGIN_ID);
		return flagValue(saved, SETTINGS_KEYS.accountMenuOnSitePages);
	} catch {
		return SETTINGS_DEFAULTS.accountMenuOnSitePages;
	}
}

export const accountMenuPageFragmentHandler: PageFragmentHandler = async (
	event: PageFragmentEvent,
	_ctx: PluginContext,
) => {
	const pathname = event.page.path ?? "";
	if (shouldSkipPath(pathname)) return null;
	if (!(await accountMenuEnabled())) return null;

	return [
		{
			kind: "html",
			placement: "head",
			html: `<style>${FRAGMENT_STYLES}</style>`,
			key: `${FRAGMENT_KEY}:styles`,
		},
		{
			kind: "html",
			placement: "body:end",
			html: FRAGMENT_HTML,
			key: `${FRAGMENT_KEY}:markup`,
		},
		{
			kind: "inline-script",
			placement: "body:end",
			code: FRAGMENT_SCRIPT,
			key: `${FRAGMENT_KEY}:script`,
		},
	];
};