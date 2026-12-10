import test from "node:test";
import assert from "node:assert/strict";
import { readProjectFile, readSourceTree } from "./helpers/source-tree.mjs";

const appSource = await readSourceTree("app/crm");
const accessScreen = await readProjectFile("app/crm/features/access/AccessScreen.tsx");
const loginRoute = await readProjectFile("app/login/page.tsx");

test("hosted deployments expose the password login screen", () => {
  assert.match(appSource, /const showLogin = \(access\?\.status \?\? 401\) === 401;/);
  assert.doesNotMatch(appSource, /const showLogin = localBrowser/);
  assert.match(accessScreen, /data-testid="local-login-form"/);
  assert.match(accessScreen, /name="email"[\s\S]*?type="email"/);
  assert.match(accessScreen, /name="password"[\s\S]*?type="password"/);
});

test("the public login route resolves to the secure authentication screen", () => {
  assert.match(loginRoute, /redirect\("\/"\)/);
});
