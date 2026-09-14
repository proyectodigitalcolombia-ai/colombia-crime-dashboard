import { build } from "esbuild";
import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

const directory = new URL("../.test-build", import.meta.url).pathname;
const output = join(directory, "crime-importer.test.cjs");

try {
  await mkdir(directory, { recursive: true });
  await build({
    entryPoints: [new URL("../src/routes/crimes.importer.test.ts", import.meta.url).pathname],
    outfile: output,
    bundle: true,
    platform: "node",
    format: "cjs",
    packages: "external",
    plugins: [{
      name: "isolate-importer-dependencies",
      setup(build) {
        build.onResolve({ filter: /^@workspace\/db$/ }, () => ({
          path: "workspace-db-test-stub",
          namespace: "test-stub",
        }));
        build.onLoad({ filter: /^workspace-db-test-stub$/, namespace: "test-stub" }, () => ({
          loader: "ts",
          resolveDir: new URL("../", import.meta.url).pathname,
          contents: `
            import { integer, pgTable, serial, text, timestamp } from "drizzle-orm/pg-core";
            export const crimeStatsTable = pgTable("crime_stats", {
              id: serial("id").primaryKey(),
              year: integer("year").notNull(),
              month: integer("month").notNull(),
              crimeTypeId: text("crime_type_id").notNull(),
              crimeTypeName: text("crime_type_name").notNull(),
              department: text("department").notNull(),
              count: integer("count").notNull(),
            });
            export const refreshLogTable = pgTable("refresh_log", {
              id: serial("id").primaryKey(),
              lastRefreshed: timestamp("last_refreshed"),
              nextRefresh: timestamp("next_refresh"),
              status: text("status"),
              source: text("source"),
              message: text("message"),
              recordCount: integer("record_count"),
            });
            export const usersTable = pgTable("users", {
              id: serial("id").primaryKey(),
              email: text("email").notNull(),
              passwordHash: text("password_hash").notNull(),
            });
            export const pool = { connect() { throw new Error("Unexpected real pool access in importer test"); } };
            export const db = { transaction() { throw new Error("Unexpected real database access in importer test"); } };
          `,
        }));
        build.onResolve({ filter: /^\.\.\/lib\/logger$/ }, () => ({
          path: "logger-test-stub",
          namespace: "test-stub",
        }));
        build.onLoad({ filter: /^logger-test-stub$/, namespace: "test-stub" }, () => ({
          loader: "ts",
          contents: "export const logger = { info() {}, error() {}, warn() {}, debug() {} };",
        }));
        build.onResolve({ filter: /^\.\/auth$/ }, () => ({
          path: "auth-test-stub",
          namespace: "test-stub",
        }));
        build.onLoad({ filter: /^auth-test-stub$/, namespace: "test-stub" }, () => ({
          loader: "ts",
          contents: "export const requireAdmin = (_req, _res, next) => next();",
        }));
      },
    }],
    sourcemap: "inline",
  });
  const result = spawnSync(
    process.execPath,
    ["--expose-gc", "--test", "--test-isolation=none", output],
    { stdio: "inherit" },
  );
  process.exitCode = result.status ?? 1;
} finally {
  await rm(directory, { recursive: true, force: true });
}