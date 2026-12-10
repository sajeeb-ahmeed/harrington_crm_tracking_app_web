import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const source = await readFile(new URL("../app/crm/features/users/UserForms.tsx", import.meta.url), "utf8");
const createFormSource = source.split("export function UserEditForm")[0];
const styles = await readFile(new URL("../app/styles/visual-system.css", import.meta.url), "utf8");

test("team-member form replaces ambiguous native validation with visible field guidance", () => {
  assert.match(createFormSource, /<form[^>]+noValidate[^>]+onSubmit=\{handleSubmit\}/);
  assert.match(createFormSource, /Select the employee’s base location\./);
  assert.match(createFormSource, /Complete the highlighted fields/);
  assert.match(createFormSource, /scrollIntoView\(\{ behavior: "smooth", block: "center" \}\)/);
  assert.match(styles, /\.form-validation-summary/);
  assert.match(styles, /scroll-padding-block:\s*20px 112px/);
});

test("structured manager and department selections submit canonical IDs and matching display names", () => {
  assert.match(createFormSource, /name="managerUserId" value=\{managerUserId\}/);
  assert.match(createFormSource, /type="hidden" name="manager" value=\{managerName\}/);
  assert.match(createFormSource, /name="departmentId" value=\{departmentId\}/);
  assert.match(createFormSource, /type="hidden" name="department" value=\{departmentName\}/);
  assert.doesNotMatch(createFormSource, /label="Department display name"/);
  assert.doesNotMatch(createFormSource, /label="Manager display name"/);
});

test("base location and territory are visibly marked required", () => {
  assert.match(createFormSource, /Field label="Base location" required/);
  assert.match(createFormSource, /Field label="Territory" required/);
  assert.match(createFormSource, /<option value="">Select a base location<\/option>/);
});
