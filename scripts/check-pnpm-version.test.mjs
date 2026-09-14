import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";

import { checkPnpmVersion } from "./check-pnpm-version.mjs";

const expectedVersion = "10.26.1";

function withFixture(options = {}, callback) {
  const packageManager = Object.hasOwn(options, "packageManager")
    ? options.packageManager
    : `pnpm@${expectedVersion}`;
  const renderVersion = Object.hasOwn(options, "renderVersion")
    ? options.renderVersion
    : expectedVersion;
  const root = mkdtempSync(join(tmpdir(), "check-pnpm-version-"));

  writeFileSync(
    join(root, "package.json"),
    JSON.stringify(
      packageManager === undefined ? {} : { packageManager },
      null,
      2,
    ),
  );
  writeFileSync(
    join(root, "render.yaml"),
    renderVersion === undefined
      ? "services:\n  - name: test\n"
      : `services:\n  - name: test\n    buildCommand: npm install -g pnpm@${renderVersion}\n`,
  );

  try {
    return callback(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("accepts aligned pnpm declarations", () => {
  withFixture({}, (root) => {
    assert.equal(checkPnpmVersion(root), expectedVersion);
  });
});

test("reports both files and versions when declarations are mismatched", () => {
  withFixture({ renderVersion: "10.25.0" }, (root) => {
    assert.throws(
      () => checkPnpmVersion(root),
      (error) => {
        assert.match(error.message, /package\.json/);
        assert.match(error.message, /render\.yaml/);
        assert.match(error.message, /pnpm@10\.26\.1/);
        assert.match(error.message, /pnpm@10\.25\.0/);
        return true;
      },
    );
  });
});

test("reports package.json when its pnpm declaration is absent", () => {
  withFixture({ packageManager: undefined }, (root) => {
    assert.throws(
      () => checkPnpmVersion(root),
      (error) => {
        assert.match(error.message, /package\.json/);
        assert.match(error.message, /render\.yaml/);
        return true;
      },
    );
  });
});

test("reports render.yaml when its pnpm declaration is absent", () => {
  withFixture({ renderVersion: undefined }, (root) => {
    assert.throws(
      () => checkPnpmVersion(root),
      (error) => {
        assert.match(error.message, /package\.json/);
        assert.match(error.message, /render\.yaml/);
        assert.match(error.message, /pnpm@10\.26\.1/);
        return true;
      },
    );
  });
});
