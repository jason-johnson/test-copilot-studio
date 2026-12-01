import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { loadAll } from 'js-yaml';
import SwaggerParser from '@apidevtools/swagger-parser';
import { render, root, run, sampleState, versions } from './lib.mjs';

try {
  const directory = join(root, '.demo/sample');
  render(sampleState(), directory);
  run(process.execPath, ['--test'], { cwd: root, stdio: 'inherit' });
  const installed = join(homedir(), '.azure/bin/bicep');
  const bicep = process.env.BICEP_BIN ?? (existsSync(installed) ? installed : 'bicep');
  run(bicep, ['build', join(root, 'infra/main.bicep'), '--outfile', join(directory, 'main.json')]);
  run(bicep, ['lint', join(root, 'infra/main.bicep')]);
  for (const script of ['lib', 'demo', 'platform', 'validate', 'smoke']) {
    run(process.execPath, ['--check', join(root, `scripts/${script}.mjs`)]);
  }
  await SwaggerParser.validate(join(directory, 'connector.yaml'));
  if (process.argv.includes('--static')) {
    console.log('PASS: static checks only (tests, script syntax, Bicep build/lint, OpenAPI).');
    console.log('NOT RUN: Helm rendering, Kubernetes/CRD schemas, MCP runtime, or cloud tests.');
    process.exit(0);
  }
  const dockerMount = ['--rm', '-v', `${root}:/repo:ro`, '-w', '/repo'];
  for (const [release, chart, repo, version, values] of [
    ['traefik', 'traefik', 'https://traefik.github.io/charts', versions.traefikChart,
      ['--namespace', 'ingress', '-f', '/repo/.demo/sample/traefik-values.yaml']],
    ['cert-manager', 'cert-manager', 'https://charts.jetstack.io', versions.certManagerChart,
      ['--namespace', 'cert-manager', '--set', 'crds.enabled=true']],
  ]) {
    const text = run('docker', ['run', ...dockerMount, 'alpine/helm:4.0.0',
      'template', release, chart, '--repo', repo, '--version', version,
      '--kube-version', versions.kubernetesSchema, ...values]);
    loadAll(text);
    writeFileSync(join(directory, `${release}-chart.yaml`), text);
  }
  run('docker', ['run', ...dockerMount, `ghcr.io/yannh/kubeconform:${versions.kubeconform}`,
    '-strict', '-summary', '-kubernetes-version', versions.kubernetesSchema,
    '-skip', 'CustomResourceDefinition',
    '-schema-location', 'default', '-schema-location',
    `https://raw.githubusercontent.com/datreeio/CRDs-catalog/${versions.crdSchemas}/{{.Group}}/{{.ResourceKind}}_{{.ResourceAPIVersion}}.json`,
    '.demo/sample/workload.yaml', '.demo/sample/https.yaml',
    '.demo/sample/traefik-chart.yaml', '.demo/sample/cert-manager-chart.yaml'], { stdio: 'inherit' });
  console.log('Vendor CustomResourceDefinition definitions are excluded: upstream Kubernetes schemas omit that kind.');
  console.log('Authored Certificate and ClusterIssuer resources are validated against the pinned CRD catalog.');
  const compiled = JSON.parse(readFileSync(join(directory, 'main.json'), 'utf8'));
  if (compiled.$schema !== 'https://schema.management.azure.com/schemas/2018-05-01/subscriptionDeploymentTemplate.json#') {
    throw new Error('Expected subscription-scoped compiled template.');
  }
  console.log('PASS: tests, script syntax, Bicep build/lint, OpenAPI, Helm rendering, and Kubernetes/CRD schemas.');
  console.log('No Azure, Entra, Power Platform or Kubernetes deployment commands were executed.');
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
