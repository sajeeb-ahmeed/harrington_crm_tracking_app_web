import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("async form confirmations capture the HTML form before awaiting", async () => {
  const source = await readFile("app/crm/HarringtonApp.tsx", "utf8");
  for (const handler of ["submitUser", "submitClient", "submitVisit", "submitProfile", "submitUserEdit", "submitClientEdit", "submitVisitEdit"]) {
    const start = source.indexOf(`const ${handler} = async`);
    assert.notEqual(start, -1, `${handler} must exist`);
    const section = source.slice(start, source.indexOf("\n  };", start) + 5);
    const capture = section.indexOf("const form = event.currentTarget");
    const confirmation = section.indexOf("await requestConfirmation");
    assert.ok(capture >= 0 && confirmation >= 0 && capture < confirmation, `${handler} must capture the form before awaiting confirmation`);
  }
});

test("findOneAndUpdate locks the matched row inside a transaction", async () => {
  const source = await readFile("db/sql-model.ts", "utf8");
  assert.match(source, /if \(!hasActiveTransaction\(\)\) return withTransaction\(\(\) => this\.findOneAndUpdate/);
  assert.match(source, /const before = \(await this\.rows\(filter, true\)\)\[0\]/);
  assert.match(source, /return \(options\.new \|\| options\.returnDocument === "after"\) \? new SqlDocument\(this, next\)/);
  assert.doesNotMatch(source, /return this\.findOne\(filter\)/);
});

test("attendance UI refreshes server state after conflicts and blocks duplicate submissions", async () => {
  const source = await readFile("app/crm/enterprise/AttendanceWorkspace.tsx", "utf8");
  assert.match(source, /const \[submitting, setSubmitting\] = useState\(false\)/);
  assert.match(source, /if \(submitting\) return/);
  assert.match(source, /if \(!response\.ok\) \{[\s\S]*await load\(\)/);
});
