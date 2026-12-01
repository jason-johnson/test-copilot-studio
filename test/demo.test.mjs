import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadAll } from 'js-yaml';
import {
  assertTarget, certificateReady, federation, render, root, run, runtime, sampleState, scopeId,
  serverAppBody, template, validateMetadata, validateOptions, versions, writeJson,
} from '../scripts/lib.mjs';

const account = {
  id: sampleState().subscription, tenantId: sampleState().tenant, environmentName: 'AzureCloud',
};

test('command runner supports inherited output and captures stderr diagnostics without hiding failures', () => {
  assert.equal(run(process.execPath, ['-e', ''], { stdio: 'inherit' }), '');
  assert.equal(run(process.execPath, ['-e', 'process.stderr.write("startup failure")'], { combinedOutput: true }), 'startup failure');
  assert.equal(run(process.execPath, ['-e', ''], { json: true }), null);
  assert.throws(() => run(process.execPath, ['-e', 'process.exit(2)']), /failed \(2\)/);
  assert.throws(() => run(process.execPath, ['-e', 'process.exit(3)'], { stdio: 'inherit' }),
    /failed \(3\); no captured output/);
  assert.throws(() => run('copilot-mcp-nonexistent-tool', []), /not found on PATH/);
});

function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'copilot-mcp-test-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

test('render produces matching identity, protected backend, read-only tools, and HTTPS contract', t => {
  const directory = fixture(t);
  const state = sampleState();
  render(state, directory);
  const docs = loadAll(readFileSync(join(directory, 'workload.yaml'), 'utf8'));
  const deployment = docs.find(doc => doc.kind === 'Deployment');
  const serviceAccount = docs.find(doc => doc.kind === 'ServiceAccount');
  const container = deployment.spec.template.spec.containers[0];
  assert.equal(serviceAccount.metadata.annotations['azure.workload.identity/client-id'], state.server.appId);
  assert.equal(deployment.spec.template.metadata.labels['azure.workload.identity/use'], 'true');
  assert.equal(deployment.spec.replicas, 1);
  assert.ok(container.image.includes('@sha256:'));
  assert.ok(container.args.includes('--read-only'));
  assert.ok(container.args.includes('--disable-caching'));
  assert.ok(container.args.includes('UseOnBehalfOf'));
  assert.ok(!container.args.includes('--dangerously-disable-http-incoming-auth'));
  const env = Object.fromEntries(container.env.map(entry => [entry.name, entry.value]));
  assert.equal(env.AzureAd__ClientCredentials__0__SourceType, 'SignedAssertionFilePath');
  assert.equal(env.AzureAd__ClientCredentials__0__SignedAssertionFileDiskPath, '/var/run/secrets/azure/tokens/azure-identity-token');
  assert.ok(!Object.keys(env).some(name => /secret/i.test(name)));
  const policy = docs.find(doc => doc.kind === 'NetworkPolicy');
  assert.equal(policy.spec.ingress[0].from[0].namespaceSelector.matchLabels['kubernetes.io/metadata.name'], 'ingress');
  assert.ok(policy.spec.egress[1].to[0].ipBlock.except.includes('169.254.0.0/16'));
  const settings = JSON.parse(readFileSync(join(directory, 'connector-settings.json')));
  assert.equal(settings.clientId, state.client.appId);
  assert.equal(settings.resourceUrl, state.server.appId);
  assert.equal(settings.enableOnBehalfOfLogin, true);
  const https = readFileSync(join(directory, 'https.yaml'), 'utf8');
  assert.ok(https.includes('acme-staging-v02'));
  state.production = true;
  render(state, directory);
  const productionHttps = loadAll(readFileSync(join(directory, 'https.yaml'), 'utf8'));
  assert.equal(productionHttps[0].spec.acme.server, 'https://acme-v02.api.letsencrypt.org/directory');
  assert.equal(productionHttps[1].spec.issuerRef.name, productionHttps[0].metadata.name);
  assert.notEqual(productionHttps[0].metadata.name, loadAll(https)[0].metadata.name);
});

test('certificate promotion cannot pass using a stale staging-generation Ready condition', () => {
  const certificate = {
    metadata: { generation: 2 },
    spec: { issuerRef: { name: 'azure-mcp-production' } },
    status: { conditions: [{ type: 'Ready', status: 'True', observedGeneration: 1 }] },
  };
  assert.equal(certificateReady(certificate, 'azure-mcp-production'), false);
  certificate.status.conditions[0].observedGeneration = 2;
  assert.equal(certificateReady(certificate, 'azure-mcp-production'), true);
  assert.equal(certificateReady(certificate, 'azure-mcp-staging'), false);
});

test('template rejects missing data and safely escapes runtime strings', () => {
  assert.throws(() => template('host: "${FQDN}"', {}), /Missing template/);
  const text = template('value: "${VALUE}"', { VALUE: 'a"\nb: injected' });
  assert.equal(loadAll(text)[0].value, 'a"\nb: injected');
  assert.throws(() => render({ ...sampleState(), server: undefined }, '/unused'), /missing server/);
});

test('OAuth metadata accepts equivalent root URLs but rejects mismatched origin, path, or issuer', () => {
  const endpoint = 'https://sample.eastus2.cloudapp.azure.com/';
  const metadata = {
    resource: endpoint.slice(0, -1),
    authorization_servers: [`https://login.microsoftonline.com/${account.tenantId}/v2.0`],
  };
  validateMetadata(metadata, endpoint, account.tenantId);
  for (const resource of ['http://sample.eastus2.cloudapp.azure.com', `${endpoint}other`, 'https://other.example/']) {
    assert.throws(() => validateMetadata({ ...metadata, resource }, endpoint, account.tenantId), /does not match/);
  }
  assert.throws(() => validateMetadata({
    ...metadata, authorization_servers: [`https://attacker.example/${account.tenantId}/v2.0`],
  }, endpoint, account.tenantId), /does not match/);
});

test('server uses delegated permissions and direct projected-token federation, no app-only roles', () => {
  const body = serverAppBody('demo', 'owner');
  assert.ok(body.requiredResourceAccess.every(permission => permission.resourceAccess.every(access => access.type === 'Scope')));
  assert.equal(body.api.oauth2PermissionScopes[0].id, scopeId);
  assert.equal(body.signInAudience, 'AzureADMyOrg');
  assert.deepEqual(federation('https://issuer/'), {
    name: 'aks-azure-mcp', issuer: 'https://issuer/',
    subject: 'system:serviceaccount:azure-mcp:azure-mcp',
    audiences: ['api://AzureADTokenExchange'],
    description: 'Projected AKS service-account assertion for the MCP server OBO credential.',
  });
  assert.throws(() => federation('http://issuer/'), /HTTPS/);
});

test('target and input guards reject dangerous paths, wrong subscriptions/tenants, and invalid principals', () => {
  for (const name of ['../other', 'Demo', 'a', 'name-with-dashes']) {
    assert.throws(() => validateOptions({ name }), /--name/);
  }
  assert.throws(() => validateOptions({ name: 'demo', email: 'bad\nmail' }), /email/);
  assert.throws(() => validateOptions({ name: 'demo', 'user-a': 'not-an-object-id' }), /UUID/);
  assert.throws(() => validateOptions({ name: 'demo', 'user-a': account.id, 'user-b': account.id }), /different/);
  assert.throws(() => assertTarget({ sample: true }, account), /Sample/);
  assert.throws(() => assertTarget({ subscription: 'other' }, account), /Subscription/);
  assert.throws(() => assertTarget({ tenant: 'other' }, account), /Tenant/);
  assert.throws(() => assertTarget({}, { ...account, environmentName: 'AzureUSGovernment' }), /public cloud/);
});

function mockRuntime(t, responses, initial = {}) {
  const name = `test${process.pid}${Math.floor(Math.random() * 10000)}`;
  const directory = join(root, '.demo', name);
  const state = { name, ...initial };
  writeJson(join(directory, 'state.json'), state);
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const calls = [];
  const execute = (command, args) => {
    calls.push({ command, args });
    if (args[0] === 'account' && args[1] === 'show') return account;
    return responses(command, args, calls);
  };
  return { app: runtime({ name }, execute), calls, directory, name, execute };
}

test('workload checks both local clients before cloud access or saving production mode', async t => {
  for (const missing of ['helm', 'kubectl']) {
    const fixture = mockRuntime(t, (command, args) => {
      if (command === missing) throw new Error(`${command} is missing`);
      if (command === 'helm' && args[0] === 'version') return 'v4.0.0';
      throw new Error(`Unexpected command ${command} ${args.join(' ')}`);
    }, { outputs: sampleState().outputs, production: false });
    const app = runtime({ name: fixture.name, production: true }, fixture.execute);
    await assert.rejects(app.workload(), new RegExp(`${missing} is missing`));
    assert.ok(fixture.calls.every(call => call.command !== 'az'));
    assert.equal(JSON.parse(readFileSync(join(fixture.directory, 'state.json'))).production, false);
  }
});

test('destroy requires exact confirmation before any mutation', async t => {
  const { app, calls } = mockRuntime(t, () => { throw new Error('Unexpected non-account command'); });
  await assert.rejects(app.destroy(), /requires --confirm/);
  assert.ok(calls.every(call => call.args[0] === 'account'));
});

test('deploy refuses to adopt unrelated resource groups before stack creation', async t => {
  const fixture = mockRuntime(t, (_, args) => {
    if (args[0] === 'group' && args[1] === 'exists') return true;
    if (args[0] === 'group' && args[1] === 'show') return { tags: { project: 'somebody-else' } };
    throw new Error(`Unexpected command ${args.join(' ')}`);
  }, { email: 'operator@example.com' });
  await assert.rejects(fixture.app.deploy(), /unrelated resource group/);
  assert.ok(!fixture.calls.some(call => call.args.includes('create')));
});

test('identity recovers existing tagged apps, never duplicates or creates secrets', t => {
  let name;
  let owner;
  const fixture = mockRuntime(t, (_, args) => {
    const url = args[args.indexOf('--url') + 1];
    const method = args[args.indexOf('--method') + 1];
    if (method === 'GET' && url.includes('displayName')) {
      const kind = url.includes('-mcp-client') ? 'client' : 'server';
      return { value: [{ id: `${kind}-id`, appId: `${kind}-app`, tags: [owner] }] };
    }
    if (method === 'GET' && url.includes('servicePrincipals')) return { value: [{ id: 'existing-principal' }] };
    if (method === 'GET' && url.includes('federatedIdentityCredentials')) return { value: [{ id: 'fic', name: 'aks-azure-mcp' }] };
    if (method === 'PATCH') return null;
    throw new Error(`Unexpected ${method} ${url}`);
  }, { outputs: sampleState().outputs });
  name = fixture.name;
  owner = `copilot-mcp-demo:${account.id}:${name}`;
  fixture.app.connect();
  fixture.app.identity();
  fixture.app.identity();
  assert.ok(!fixture.calls.some(call => call.args.includes('POST')));
  assert.ok(!fixture.calls.some(call => call.args.some(arg => /password|addPassword|reset/i.test(arg))));
  const saved = JSON.parse(readFileSync(join(fixture.directory, 'state.json')));
  assert.equal(saved.server.id, 'server-id');
  assert.equal(saved.client.id, 'client-id');
});

test('partial identity failure preserves newly created app ownership for retry/cleanup', t => {
  const fixture = mockRuntime(t, (_, args) => {
    const url = args[args.indexOf('--url') + 1];
    const method = args[args.indexOf('--method') + 1];
    if (method === 'GET' && url.includes('displayName')) return { value: [] };
    if (method === 'POST' && url.endsWith('/applications')) return { id: 'created-object', appId: 'created-client' };
    throw new Error('Graph propagation failure');
  }, { outputs: sampleState().outputs });
  fixture.app.connect();
  assert.throws(() => fixture.app.identity(), /Graph propagation/);
  const saved = JSON.parse(readFileSync(join(fixture.directory, 'state.json')));
  assert.equal(saved.client.id, 'created-object');
  assert.ok(saved.owner);
});

test('cloud failure propagates rather than reporting deployment success', async t => {
  const fixture = mockRuntime(t, (_, args) => {
    if (args[0] === 'group') return false;
    if (args[0] === 'stack' && args[2] === 'list') return [];
    throw new Error('QuotaExceeded');
  }, { email: 'operator@example.com' });
  await assert.rejects(fixture.app.deploy(), /QuotaExceeded/);
  assert.ok(!JSON.parse(readFileSync(join(fixture.directory, 'state.json'))).outputs);
});

test('deploy saves stack outputs and owned app IDs and renders the user-run connector', async t => {
  const fixture = mockRuntime(t, (_, args) => {
    if (args[0] === 'group') return false;
    if (args[0] === 'stack' && args[2] === 'list') return [];
    if (args[0] === 'stack' && args[2] === 'create') {
      assert.ok(args.includes('--yes'));
      assert.ok(args.includes('deleteAll'));
      assert.ok(args.includes('vmSize=Standard_D4s_v6'));
      assert.ok(args.includes('nodeCount=2'));
      return {
        outputs: Object.fromEntries(Object.entries(sampleState().outputs).map(([key, value]) => [key, { value }])),
      };
    }
    const url = args[args.indexOf('--url') + 1];
    const method = args[args.indexOf('--method') + 1];
    if (method === 'GET') return { value: [] };
    if (method === 'POST' && url.endsWith('/applications')) {
      const body = JSON.parse(readFileSync(args[args.indexOf('--body') + 1].slice(1)));
      return body.displayName.endsWith('-client') ? sampleState().client : sampleState().server;
    }
    if (method === 'POST' || method === 'PATCH') return null;
    throw new Error(`Unexpected command ${args.join(' ')}`);
  }, { email: 'operator@example.com' });
  await fixture.app.deploy();
  const saved = JSON.parse(readFileSync(join(fixture.directory, 'state.json')));
  assert.equal(saved.server.id, sampleState().server.id);
  assert.equal(saved.outputs.fqdn, sampleState().outputs.fqdn);
  assert.ok(existsSync(join(fixture.directory, 'connector.yaml')));
});

test('deploy forwards an explicit eligible VM size and node count and rejects a single system node', async t => {
  const fixture = mockRuntime(t, (_, args) => {
    if (args[0] === 'group') return false;
    if (args[0] === 'stack' && args[2] === 'list') return [];
    if (args[0] === 'stack' && args[2] === 'create') {
      assert.ok(args.includes('vmSize=Standard_D4as_v6'));
      assert.ok(args.includes('nodeCount=3'));
      throw new Error('Stopped at mocked deployment');
    }
    throw new Error(`Unexpected command ${args.join(' ')}`);
  }, { email: 'operator@example.com' });
  const app = runtime({ name: fixture.name, 'vm-size': 'Standard_D4as_v6', nodes: '3' }, fixture.execute);
  await assert.rejects(app.deploy(), /Stopped at mocked deployment/);
  assert.throws(() => runtime({ name: fixture.name, nodes: '1' }, fixture.execute), /--nodes must be 2-3/);
});

test('updating an owned stack requires explicit confirmation before its deleteAll operation', async t => {
  const fixture = mockRuntime(t, (_, args) => {
    if (args[0] === 'group') return false;
    if (args[0] === 'stack' && args[2] === 'list') {
      return [{ name: fixture.name, tags: { owner: `copilot-mcp-demo:${account.id}:${fixture.name}` } }];
    }
    throw new Error('Unexpected mutation');
  }, { email: 'operator@example.com' });
  await assert.rejects(fixture.app.deploy(), /Updating a stack can delete/);
  assert.ok(!fixture.calls.some(call => call.args.includes('create')));
});

test('destroy stops on residual node resources before deleting Entra identities', async t => {
  const fixture = mockRuntime(t, (_, args) => {
    if (args[0] === 'stack') return [];
    if (args[0] === 'group') return [{ name: sampleState().outputs.nodeResourceGroup }];
    throw new Error('Unexpected Entra mutation');
  }, { outputs: sampleState().outputs });
  const app = runtime({ name: fixture.name, confirm: fixture.name }, fixture.execute);
  await assert.rejects(app.destroy(), /Resource groups remain/);
  assert.ok(!fixture.calls.some(call => call.args[0] === 'rest'));
});

test('saved tenant mismatch blocks cloud operations even when login is valid', t => {
  const fixture = mockRuntime(t, () => { throw new Error('Unexpected mutation'); }, { tenant: 'wrong' });
  assert.throws(() => fixture.app.connect(), /Tenant differs/);
  assert.equal(fixture.calls.length, 1);
});

test('local render and version manifest do not require cloud execution', t => {
  const directory = fixture(t);
  render(sampleState(), directory);
  assert.ok(existsSync(join(directory, 'connector.yaml')));
  assert.match(versions.mcpImage, /:4\.0\.0-beta\.11@sha256:[a-f0-9]{64}$/);
});
