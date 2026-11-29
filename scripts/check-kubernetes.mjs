import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadAll } from 'js-yaml';

function containers(document) {
  return document?.spec?.template?.spec?.containers ?? [];
}

function deploymentViolations(document, source) {
  const violations = [];
  const pod = document.spec?.template?.spec;
  if ((document.spec?.replicas ?? 0) < 2)
    violations.push(`${source}: Deployment requires >= 2 replicas`);
  if (pod?.automountServiceAccountToken !== false) {
    violations.push(`${source}: Deployment must disable ServiceAccount token automount`);
  }
  for (const container of containers(document)) {
    const prefix = `${source}: container ${container.name ?? '<unnamed>'}`;
    if (!container.resources?.requests || !container.resources?.limits) {
      violations.push(`${prefix} must define resource requests and limits`);
    }
    if (!container.readinessProbe || !container.livenessProbe || !container.startupProbe) {
      violations.push(`${prefix} must define startup, readiness and liveness probes`);
    }
    if (container.securityContext?.allowPrivilegeEscalation !== false) {
      violations.push(`${prefix} must disable privilege escalation`);
    }
    if (container.securityContext?.readOnlyRootFilesystem !== true) {
      violations.push(`${prefix} must use a read-only root filesystem`);
    }
    if (container.image?.endsWith(':latest') || !container.image) {
      violations.push(`${prefix} must use an explicit image reference`);
    }
  }
  return violations;
}

function networkPolicyViolations(document, source) {
  const violations = [];
  for (const rule of document.spec?.egress ?? []) {
    for (const peer of rule.to ?? []) {
      const labels = peer.namespaceSelector?.matchLabels ?? {};
      const selectsPlatform = labels['networking.nova-cbb.io/platform-services'] === 'true';
      const selectsIngress = labels['networking.nova-cbb.io/ingress'] === 'true';
      if ((selectsPlatform || selectsIngress) && !peer.podSelector) {
        violations.push(
          `${source}: egress namespaceSelector for trusted services must be combined with podSelector`,
        );
      }
    }
  }
  return violations;
}

export function validateKubernetesDocuments(entries) {
  const violations = [];
  const kinds = new Set();
  for (const { document, source } of entries) {
    if (!document || typeof document !== 'object') continue;
    kinds.add(document.kind);
    if (document.kind === 'Deployment') violations.push(...deploymentViolations(document, source));
    if (document.kind === 'NetworkPolicy') {
      violations.push(...networkPolicyViolations(document, source));
    }
  }
  for (const required of ['Deployment', 'HorizontalPodAutoscaler', 'PodDisruptionBudget']) {
    if (!kinds.has(required)) violations.push(`deploy/k8s: missing required ${required} manifest`);
  }
  return violations.sort();
}

export async function collectKubernetesViolations(directory) {
  const entries = [];
  for (const name of (await readdir(directory)).filter((file) => /\.ya?ml$/.test(file)).sort()) {
    const source = path.join(directory, name);
    try {
      loadAll(await readFile(source, 'utf8'), (document) => entries.push({ document, source }));
    } catch (error) {
      entries.push({
        document: undefined,
        source,
        parseError: error instanceof Error ? error.message : String(error),
      });
    }
  }
  const violations = entries
    .filter((entry) => entry.parseError)
    .map((entry) => `${entry.source}: invalid YAML: ${entry.parseError}`);
  return [...violations, ...validateKubernetesDocuments(entries)].sort();
}

async function main() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const violations = await collectKubernetesViolations(path.join(root, 'deploy/k8s'));
  if (violations.length > 0) {
    console.error(`Kubernetes baseline check failed (${violations.length} violation(s)):`);
    for (const violation of violations) console.error(`- ${violation}`);
    process.exitCode = 1;
    return;
  }
  console.log('Kubernetes baseline check passed.');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
