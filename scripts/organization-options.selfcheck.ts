import { equal } from "./assert.js";
import { buildOrganizationPluginOptions } from "../src/organization-options.js";

const sent: Array<{ to: string; text: string }> = [];
const email = { async send(message: { to: string; subject: string; text: string }) { sent.push(message); } };
const defaults = buildOrganizationPluginOptions({ baseURL: "https://example.com" }, email);
equal("sendInvitationEmail" in defaults, false);
equal("requireEmailVerificationOnInvitation" in defaults, false);
const profile = buildOrganizationPluginOptions({ baseURL: "https://example.com", teamsEnabled: true, organizationProfileRegistered: true, organizationPluginConfig: { custom: "kept" } }, email);
equal(profile.custom, "kept");
equal((profile.teams as { enabled: boolean }).enabled, true);
equal(profile.requireEmailVerificationOnInvitation, true);
await (profile.sendInvitationEmail as (input: unknown) => Promise<void>)({ id: "invite", email: "a@example.com", organization: { name: "Example" } });
equal(sent[0]?.to, "a@example.com");
equal(sent[0]?.text.includes("invitationId=invite"), true);
console.log("organization-options self-check: all cases passed");
