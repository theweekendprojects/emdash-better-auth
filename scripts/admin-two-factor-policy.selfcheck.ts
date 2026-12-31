import { adminSessionDecision, allowsAdminTwoFactorAction } from "../src/admin-two-factor-policy.js";
import { equal } from "./assert.js";

equal(adminSessionDecision(true, false, false, "/api/auth/sign-in/email"), "enroll");
equal(adminSessionDecision(true, true, false, "/api/auth/sign-in/email"), "deny");
equal(adminSessionDecision(true, true, false, "/api/auth/two-factor/verify-totp"), "mark-and-bridge");
equal(adminSessionDecision(true, true, false, "/api/auth/two-factor/verify-backup-code"), "mark-and-bridge");
equal(adminSessionDecision(true, true, true, "/api/auth/sign-in/email"), "bridge");
equal(adminSessionDecision(false, false, false, "/api/auth/sign-in/email"), "bridge");
equal(allowsAdminTwoFactorAction(false, true, "/two-factor/disable"), false);
equal(allowsAdminTwoFactorAction(true, false, "/two-factor/enable"), true);
equal(allowsAdminTwoFactorAction(true, false, "/admin/list-users"), false);
console.log("admin two-factor policy self-check passed");
