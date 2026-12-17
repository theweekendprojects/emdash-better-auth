import { equal } from "./assert.js";
import { shouldSkipPath } from "../src/account-menu-paths.js";

for (const path of ["/_emdash", "/auth/sign-in", "/account/", "/api/auth/get-session", "/login", "/signup", "/admin/users", "/organization", "/audit-log"]) {
	equal(shouldSkipPath(path), true);
}
for (const path of ["/", "/administrator", "/login-help", "/authentication", "/accounting", "/api/authors", "/posts"]) {
	equal(shouldSkipPath(path), false);
}
console.log("account-menu-paths self-check: all cases passed");
