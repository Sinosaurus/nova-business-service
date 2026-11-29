import test from 'node:test';
import assert from 'node:assert/strict';
import { validateKubernetesDocuments } from './check-kubernetes.mjs';

const secureDeployment = {
  kind: 'Deployment',
  spec: {
    replicas: 2,
    template: {
      spec: {
        automountServiceAccountToken: false,
        containers: [
          {
            name: 'api',
            image: 'registry.local/api:1.0.0',
            resources: { requests: { cpu: '100m' }, limits: { cpu: '1' } },
            startupProbe: {},
            readinessProbe: {},
            livenessProbe: {},
            securityContext: { allowPrivilegeEscalation: false, readOnlyRootFilesystem: true },
          },
        ],
      },
    },
  },
};

const required = [
  { source: 'deployment.yaml', document: secureDeployment },
  { source: 'hpa.yaml', document: { kind: 'HorizontalPodAutoscaler' } },
  { source: 'pdb.yaml', document: { kind: 'PodDisruptionBudget' } },
];

test('accepts the secure deployment baseline and a scoped platform egress peer', () => {
  const entries = [
    ...required,
    {
      source: 'networkpolicy.yaml',
      document: {
        kind: 'NetworkPolicy',
        spec: {
          egress: [
            {
              to: [
                {
                  namespaceSelector: {
                    matchLabels: { 'networking.nova-cbb.io/platform-services': 'true' },
                  },
                  podSelector: { matchLabels: { app: 'postgres' } },
                },
              ],
            },
          ],
        },
      },
    },
  ];

  assert.deepEqual(validateKubernetesDocuments(entries), []);
});

test('rejects broad trusted-namespace egress and an insecure single-replica deployment', () => {
  const insecure = structuredClone(secureDeployment);
  insecure.spec.replicas = 1;
  insecure.spec.template.spec.automountServiceAccountToken = true;
  insecure.spec.template.spec.containers[0].image = 'registry.local/api:latest';

  const violations = validateKubernetesDocuments([
    ...required.slice(1),
    { source: 'deployment.yaml', document: insecure },
    {
      source: 'networkpolicy.yaml',
      document: {
        kind: 'NetworkPolicy',
        spec: {
          egress: [
            {
              to: [
                {
                  namespaceSelector: {
                    matchLabels: { 'networking.nova-cbb.io/platform-services': 'true' },
                  },
                },
              ],
            },
          ],
        },
      },
    },
  ]);

  assert.equal(violations.length, 4);
  assert.match(violations.join('\n'), /requires >= 2 replicas/);
  assert.match(violations.join('\n'), /disable ServiceAccount token/);
  assert.match(violations.join('\n'), /explicit image reference/);
  assert.match(violations.join('\n'), /combined with podSelector/);
});
