import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SOURCE_EXTENSIONS = new Set(['.cjs', '.cts', '.js', '.mjs', '.mts', '.ts']);
const IMPORT_PATTERNS = [
  /(?:import|export)\s+(?:type\s+)?(?:[^'";]*?\s+from\s+)?['"]([^'"]+)['"]/g,
  /import\(\s*['"]([^'"]+)['"]\s*\)/g,
  /require\(\s*['"]([^'"]+)['"]\s*\)/g,
];
const GLOBAL_MODULE_ALLOWLIST = new Set([
  'packages/config/src/application-config.module.ts',
  'packages/logger/src/structured-logger.module.ts',
]);

async function sourceFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(
    entries
      .filter((entry) => !['dist', 'dist-swagger', 'node_modules'].includes(entry.name))
      .map(async (entry) => {
        const target = path.join(directory, entry.name);
        if (entry.isDirectory()) return sourceFiles(target);
        return SOURCE_EXTENSIONS.has(path.extname(entry.name)) ? [target] : [];
      }),
  );
  return nested.flat();
}

function productionSource(file) {
  return (
    !file.includes(`${path.sep}__tests__${path.sep}`) && !/\.(?:e2e-)?spec\.[cm]?[jt]s$/.test(file)
  );
}

function importsFrom(source) {
  const imports = new Set();
  for (const pattern of IMPORT_PATTERNS) {
    pattern.lastIndex = 0;
    let match;
    while ((match = pattern.exec(source)) !== null) imports.add(match[1]);
  }
  return imports;
}

function relativeTo(root, file) {
  return path.relative(root, file).split(path.sep).join('/');
}

function localTarget(sourceFile, specifier) {
  return specifier.startsWith('.') ? path.resolve(path.dirname(sourceFile), specifier) : undefined;
}

function inside(directory, target) {
  const relative = path.relative(directory, target);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

function processEnvAllowed(root, file) {
  const relative = relativeTo(root, file);
  return (
    relative.startsWith('packages/config/src/') ||
    relative === 'packages/observability/src/register.ts' ||
    /^apps\/[^/]+\/src\/(?:app\.module|main)\.[cm]?[jt]s$/.test(relative) ||
    /^apps\/[^/]+\/src\/infra\/database\/data-source\.[cm]?[jt]s$/.test(relative)
  );
}

/**
 * Enforces dependency direction without requiring another build-time dependency.
 * Test code is excluded because cross-application contract tests may intentionally
 * import fixtures; production code remains subject to every rule.
 */
export async function collectViolations(root) {
  const appsRoot = path.join(root, 'apps');
  const packagesRoot = path.join(root, 'packages');
  const files = (await Promise.all([sourceFiles(appsRoot), sourceFiles(packagesRoot)]))
    .flat()
    .filter(productionSource);
  const violations = [];

  for (const file of files) {
    const source = await readFile(file, 'utf8');
    const relative = relativeTo(root, file);
    const appMatch = relative.match(/^apps\/([^/]+)\//);
    const sourceApp = appMatch?.[1];
    const isPackage = relative.startsWith('packages/');
    const layer = relative.match(/^apps\/[^/]+\/src\/modules\/[^/]+\/(domain|application)\//)?.[1];

    if (/@Global\s*\(/.test(source) && !GLOBAL_MODULE_ALLOWLIST.has(relative)) {
      violations.push(
        `${relative}: @Global is reserved for the configuration and logger composition roots`,
      );
    }

    for (const specifier of importsFrom(source)) {
      const target = localTarget(file, specifier);

      if (/^@nova-cbb\/[^/]+\//.test(specifier)) {
        violations.push(
          `${relative}: import shared packages through their public root: '${specifier}'`,
        );
      }

      if (
        relative.startsWith('packages/contracts/src/') &&
        /^(?:@nestjs\/|typeorm(?:\/|$)|express(?:\/|$))/.test(specifier)
      ) {
        violations.push(`${relative}: runtime contracts must remain framework-independent`);
      }

      if (layer === 'domain') {
        if (
          /^(?:@nestjs\/|typeorm(?:\/|$)|express(?:\/|$))/.test(specifier) ||
          /\/(?:application|infrastructure|interfaces)\//.test(specifier)
        ) {
          violations.push(`${relative}: domain code must not depend on '${specifier}'`);
        }
      }

      if (layer === 'application') {
        if (
          /^(?:@nestjs\/|typeorm(?:\/|$)|express(?:\/|$))/.test(specifier) ||
          /\/(?:infrastructure|interfaces)\//.test(specifier)
        ) {
          violations.push(`${relative}: application code must not depend on '${specifier}'`);
        }
      }

      if (sourceApp) {
        const appPackageMatch = specifier.match(/^@nova-cbb\/(rest|web)(?:\/|$)/);
        if (appPackageMatch && appPackageMatch[1] !== sourceApp) {
          violations.push(`${relative}: application '${sourceApp}' must not import '${specifier}'`);
        }

        if (target && inside(appsRoot, target)) {
          const targetApp = relativeTo(appsRoot, target).split('/')[0];
          if (targetApp && targetApp !== sourceApp) {
            violations.push(
              `${relative}: application '${sourceApp}' must not import application '${targetApp}'`,
            );
          }
        }
      }

      if (isPackage) {
        if (/^@nova-cbb\/(?:rest|web)(?:\/|$)/.test(specifier)) {
          violations.push(`${relative}: shared packages must not import '${specifier}'`);
        }
        if (target && inside(appsRoot, target)) {
          violations.push(`${relative}: shared packages must not import from apps/`);
        }
      }
    }

    if (/\bprocess\s*\.\s*env\b/.test(source) && !processEnvAllowed(root, file)) {
      violations.push(
        `${relative}: read environment variables through @nova-cbb/config, not process.env`,
      );
    }
  }

  return violations.sort();
}

async function main() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const violations = await collectViolations(root);
  if (violations.length > 0) {
    console.error(`Architecture boundary check failed (${violations.length} violation(s)):`);
    for (const violation of violations) console.error(`- ${violation}`);
    process.exitCode = 1;
    return;
  }
  console.log('Architecture boundary check passed.');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
