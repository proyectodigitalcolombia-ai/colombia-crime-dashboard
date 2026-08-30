import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const defaultRoot = resolve(import.meta.dirname, "..");

export function checkPnpmVersion(root = defaultRoot) {
  const packageJsonPath = resolve(root, "package.json");
  const renderYamlPath = resolve(root, "render.yaml");

  let packageJson;
  try {
    packageJson = JSON.parse(readFileSync(packageJsonPath, "utf8"));
  } catch (error) {
    throw new Error(`could not read ${packageJsonPath}: ${error.message}`);
  }

  const packageManager = packageJson.packageManager;
  const packageManagerMatch =
    typeof packageManager === "string" &&
    /^pnpm@([^+\s]+)$/.exec(packageManager);

  if (!packageManagerMatch) {
    throw new Error(
      `package.json must declare an exact pnpm version in packageManager (found ${JSON.stringify(packageManager)}); render.yaml must declare the same version`,
    );
  }

  let renderYaml;
  try {
    renderYaml = readFileSync(renderYamlPath, "utf8");
  } catch (error) {
    throw new Error(`could not read ${renderYamlPath}: ${error.message}`);
  }

  const renderVersions = [
    ...renderYaml.matchAll(/(?:^|\s)pnpm@([0-9][^"';&|\s]*)/gm),
  ].map((match) => match[1]);

  const expectedVersion = packageManagerMatch[1];

  if (renderVersions.length === 0) {
    throw new Error(
      `render.yaml does not declare a pnpm version in a build command; package.json declares pnpm@${expectedVersion}. Add pnpm@${expectedVersion} to render.yaml so both declarations match`,
    );
  }

  const mismatchedVersions = renderVersions.filter(
    (version) => version !== expectedVersion,
  );

  if (mismatchedVersions.length > 0) {
    const declaredVersions = [...new Set(renderVersions)].join(", ");
    throw new Error(
      `version mismatch: package.json declares pnpm@${expectedVersion}, but render.yaml declares pnpm@${declaredVersions}. Update both declarations so they match before deploying.`,
    );
  }

  return expectedVersion;
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === resolve(import.meta.filename)
) {
  try {
    const version = checkPnpmVersion();
    console.log(
      `pnpm version aligned: package.json and render.yaml both use pnpm@${version}.`,
    );
  } catch (error) {
    console.error(`pnpm version check failed: ${error.message}`);
    process.exitCode = 1;
  }
}
