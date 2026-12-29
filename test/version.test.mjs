import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { CLI_VERSION } from "../dist/types.js";

test("CLI_VERSION matches package.json", () => {
  const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.equal(CLI_VERSION, version);
});
