import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connectorProperties, pacTenant, platformRuntime } from '../scripts/platform.mjs';
import { sampleState, writeJson } from '../scripts/lib.mjs';

const environmentId = '77777777-7777-4777-8777-777777777777';
const connectorId = '88888888-8888-4888-8888-888888888888';
const key = '99999999-9999-4999-8999-999999999999';
const federation = {
  'redirect-uri': 'https://global.consent.azure-apim.net/redirect',
  issuer: 'https://login.microsoftonline.com/issuer/v2.0',
  subject: 'generated-connector-subject', audience: 'api://AzureADTokenExchange',
};
const properties = () => ({
  properties: { connectionParameters: {
    token: { type: 'oauthSetting', oAuthSettings: { identityProvider: 'aad',
      customParameters: { preserveField: { value: 'server-generated-metadata' } } } },
  } },
});

function fixture(t, options = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'copilot-platform-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const state = { ...sampleState(), name: 'demo' };
  delete state.sample;
  state.owner = `copilot-mcp-demo:${state.subscription}:demo`;
  const calls = [];
  const saved = () => JSON.parse(readFileSync(join(directory, 'state.json'), 'utf8'));
  const app = {
    directory, state, save: () => writeJson(join(directory, 'state.json'), state),
    connect: () => calls.push(['connect']),
    connector: details => calls.push(['federation', details]),
    deploy: async () => calls.push(['deploy']),
    consent: () => calls.push(['consent']),
    workload: async () => calls.push(['workload']),
    verify: async () => calls.push(['verify']),
    destroy: async () => calls.push(['destroy']),
  };
  const data = { environments: [], connectors: [], authTenant: state.tenant, version: '2.14.1',
    downloaded: properties(), failCreate: false, failImport: false, refuseDelete: false,
    emptyEnvironmentOutput: '' };
  const execute = (command, args, settings = {}) => {
    calls.push([command, ...args]);
    const arg = flag => args[args.indexOf(flag) + 1];
    if (command !== 'pac') return '';
    if (!args.length) return `Microsoft PowerPlatform CLI\nVersion: ${data.version}`;
    if (args[0] === 'auth') return args[1] === 'who' ? `Tenant Id: ${data.authTenant}\n` : '';
    if (args[0] === 'admin') {
      if (args[1] === 'list') return data.environments.length ? JSON.stringify(data.environments) : data.emptyEnvironmentOutput;
      if (args[1] === 'create') {
        assert.ok(!(args.includes('--region') && args.includes('--macro-region')),
          'PAC rejects simultaneous --region and --macro-region');
        data.environments.push({ EnvironmentId: environmentId, DisplayName: arg('--name'),
          EnvironmentUrl: 'https://demoonly.crm.dynamics.com/', OrganizationId: connectorId, Type: 'Sandbox' });
        if (data.failCreate) throw new Error('Provisioning response lost');
        return '';
      }
      if (args[1] === 'delete') { if (!data.refuseDelete) data.environments = []; return ''; }
    }
    if (args[0] === 'copilot' && args[1] === 'init') {
      mkdirSync(arg('--project-dir'), { recursive: true });
      writeFileSync(join(arg('--project-dir'), 'agent.yaml'), 'CLI-generated test fixture');
      assert.ok(!args.includes('--environment'));
      return '';
    }
    if (args[0] === 'copilot' && args[1] === 'pack') {
      writeFileSync(join(settings.cwd, 'mcp_demo.zip'), 'mock package, never uploaded');
      return '';
    }
    if (args[0] === 'solution') {
      if (args[1] === 'import') {
        if (data.failImport) throw new Error('Import denied');
        return '';
      }
      if (args[1] === 'export') { writeFileSync(arg('--path'), 'mock export, never uploaded'); return ''; }
    }
    if (args[0] === 'connector') {
      if (args[1] === 'init') {
        writeJson(join(arg('--outputDirectory'), 'apiProperties.json'), properties());
        return '';
      }
      if (args[1] === 'list') return data.connectors.length ? JSON.stringify(data.connectors) : '';
      if (args[1] === 'create') {
        const document = JSON.parse(readFileSync(arg('--api-properties-file')));
        data.connectors.push({ ConnectorId: connectorId, DisplayName: document.properties.displayName });
        return '';
      }
      if (args[1] === 'download') {
        writeJson(join(arg('--outputDirectory'), 'apiProperties.json'), data.downloaded);
        return '';
      }
      if (args[1] === 'update') {
        data.updated = JSON.parse(readFileSync(arg('--api-properties-file')));
        data.definition = JSON.parse(readFileSync(arg('--api-definition-file')));
        return '';
      }
    }
    throw new Error(`Unexpected mock command ${command} ${args.join(' ')}`);
  };
  app.save();
  return { app, state, calls, saved, data,
    platform: platformRuntime({ name: 'demo', ...options }, app, execute),
    existing() {
      state.platform = { owner: state.owner, tenant: state.tenant, key, region: 'unitedstates', macroRegion: 'north-america',
        environmentId, url: 'https://demoonly.crm.dynamics.com', agentEnvironmentId: environmentId,
        connectorId, federation: { ...federation, environmentId } };
      data.environments = [{ EnvironmentId: environmentId, DisplayName: `demo-mcp-demo-${key}`,
        EnvironmentUrl: state.platform.url, OrganizationId: connectorId, Type: 'Sandbox' }];
      data.connectors = [{ ConnectorId: connectorId, DisplayName: `demo Azure MCP ${key.slice(0, 8)}` }];
      app.save();
    } };
}

test('PAC tenant verification fails closed for missing or incorrect tenant information', () => {
  assert.equal(pacTenant(`Tenant Id: ${environmentId.toUpperCase()}\n`), environmentId);
  assert.throws(() => pacTenant('Connected, but no tenant information'), /Cannot verify/);
});

test('platform preflight rejects old CLI, wrong PAC tenant, and mismatched saved ownership before mutation', t => {
  for (const failure of ['version', 'tenant', 'owner']) {
    const f = fixture(t);
    f.existing();
    if (failure === 'version') f.data.version = '2.13.0';
    if (failure === 'tenant') f.data.authTenant = environmentId;
    if (failure === 'owner') f.state.platform.owner = 'someone-else';
    assert.throws(() => f.platform.preflight(), /Install Power Platform CLI|tenant differs|ownership\/tenant/);
    assert.ok(!f.calls.some(call => call[1] === 'admin'));
  }
});

test('platform-up handles native empty PAC lists, creates the demo once, and reports first-time setup explicitly', t => {
  const f = fixture(t);
  assert.equal(f.platform.up(), false);
  const saved = f.saved();
  assert.equal(saved.platform.environmentId, environmentId);
  assert.equal(saved.platform.agentEnvironmentId, environmentId);
  assert.equal(saved.platform.connectorId, connectorId);
  const creation = f.calls.find(call => call[1] === 'admin' && call[2] === 'create');
  assert.ok(creation.includes('Sandbox'));
  assert.ok(!creation.includes('--region'));
  assert.equal(creation[creation.indexOf('--macro-region') + 1], 'north-america');
  assert.equal(saved.platform.macroRegion, 'north-america');
  assert.ok(!f.calls.some(call => call.includes('--clientSecret') || call[1] === 'federation'));
  f.platform.up();
  assert.equal(f.calls.filter(call => call[1] === 'admin' && call[2] === 'create').length, 1);
  assert.equal(f.calls.filter(call => call[1] === 'solution' && call[2] === 'import').length, 1);
  assert.equal(f.calls.filter(call => call[1] === 'connector' && call[2] === 'create').length, 1);
});

test('a confirmed retry augments legacy US state with a valid macro-region without losing its ownership marker', t => {
  const f = fixture(t, { 'retry-create': true });
  f.state.platform = { owner: f.state.owner, tenant: f.state.tenant, key,
    region: 'unitedstates', createPending: true };
  assert.equal(f.platform.up(), false);
  const creation = f.calls.find(call => call[1] === 'admin' && call[2] === 'create');
  assert.ok(!creation.includes('--region'));
  assert.equal(creation[creation.indexOf('--macro-region') + 1], 'north-america');
  assert.ok(creation.includes(`demo-mcp-demo-${key}`));
  assert.equal(f.saved().platform.key, key);
  assert.equal(f.saved().platform.macroRegion, 'north-america');
  assert.equal(f.saved().platform.createPending, false);
});

test('macro-region overrides are forwarded, validated before provisioning, and cannot move saved deployments', t => {
  const valid = fixture(t, { 'platform-region': 'europe', 'platform-macro-region': 'europe-uk' });
  assert.equal(valid.platform.up(), false);
  const creation = valid.calls.find(call => call[1] === 'admin' && call[2] === 'create');
  assert.ok(!creation.includes('--region'));
  assert.equal(creation[creation.indexOf('--macro-region') + 1], 'europe-uk');
  for (const options of [{ 'platform-macro-region': 'unitedstates' }, { 'platform-region': 'europe' }]) {
    const invalid = fixture(t, options);
    assert.throws(() => invalid.platform.up(), /Specify --platform-macro-region/);
    assert.ok(!invalid.calls.some(call => call[1] === 'admin' && call[2] === 'create'));
    assert.equal(invalid.saved().platform.createPending, undefined);
  }
  const moved = fixture(t, { 'platform-macro-region': 'the-americas' });
  moved.existing();
  assert.throws(() => moved.platform.up(), /macro-region differs/);
  assert.ok(!moved.calls.some(call => call[1] === 'admin'));
});

test('PAC list parsing accepts explicit empty arrays but rejects unexpected JSON and malformed records before creation', t => {
  const valid = fixture(t);
  valid.data.emptyEnvironmentOutput = '[]';
  assert.equal(valid.platform.up(), false);
  for (const output of ['null', '{}', '[null]', 'not JSON']) {
    const f = fixture(t);
    f.data.emptyEnvironmentOutput = output;
    assert.throws(() => f.platform.up(), error => error instanceof SyntaxError
      || /Expected a PAC JSON array|Invalid PAC list record/.test(error.message));
    assert.ok(!f.calls.some(call => call[1] === 'admin' && call[2] === 'create'));
  }
});

test('lost environment-create response is recovered by the persisted unique ownership marker', t => {
  const f = fixture(t);
  f.data.failCreate = true;
  assert.throws(() => f.platform.up(), /response lost/);
  assert.equal(f.saved().platform.createPending, true);
  assert.equal(f.platform.up(), false);
  assert.equal(f.calls.filter(call => call[1] === 'admin' && call[2] === 'create').length, 1);
});

test('an unresolved create request cannot silently create duplicate environments', t => {
  const f = fixture(t);
  f.data.failCreate = true;
  assert.throws(() => f.platform.up(), /response lost/);
  f.data.environments = [];
  assert.throws(() => f.platform.up(), /already requested/);
  assert.equal(f.calls.filter(call => call[1] === 'admin' && call[2] === 'create').length, 1);
});

test('agent import failure preserves the environment ID and a retry does not recreate the environment', t => {
  const f = fixture(t);
  f.data.failImport = true;
  assert.throws(() => f.platform.up(), /Import denied/);
  assert.equal(f.saved().platform.environmentId, environmentId);
  assert.equal(f.saved().platform.agentEnvironmentId, undefined);
  f.data.failImport = false;
  f.platform.up();
  assert.equal(f.calls.filter(call => call[1] === 'admin' && call[2] === 'create').length, 1);
});

test('connector refresh preserves platform-managed metadata and replaces rebuilt Azure app IDs and hostname', t => {
  const f = fixture(t);
  f.existing();
  f.state.client.appId = environmentId;
  f.state.outputs.fqdn = 'rebuilt.eastus2.cloudapp.azure.com';
  assert.equal(f.platform.up(), true);
  assert.equal(f.data.updated.properties.connectionParameters.token.oAuthSettings.clientId, environmentId);
  assert.equal(f.data.updated.properties.connectionParameters.token.oAuthSettings.customParameters.preserveField.value,
    'server-generated-metadata');
  assert.equal(f.data.definition.host, f.state.outputs.fqdn);
  assert.ok(f.calls.some(call => call[0] === 'federation'));
  assert.ok(!f.calls.some(call => call[1] === 'solution' && call[2] === 'import'));
});

test('connector properties reject secret-based and non-Entra configurations', () => {
  const original = properties();
  original.properties.connectionParameters.token.oAuthSettings.clientSecret = 'test-secret-placeholder';
  assert.throws(() => connectorProperties(sampleState(), original), /Client-secret/);
  assert.throws(() => connectorProperties(sampleState(), { properties: {} }), /must use Microsoft Entra/);
});

test('platform-link saves federation once; it is never reused in a different environment', t => {
  const f = fixture(t, federation);
  f.existing();
  delete f.state.platform.federation;
  f.platform.link();
  assert.equal(f.saved().platform.federation.environmentId, environmentId);
  f.state.platform.federation.environmentId = connectorId;
  assert.throws(() => f.platform.sync(), /this exact environment/);
});

test('Power Platform deletion requires exact confirmation and refuses unrelated/default environments', t => {
  const unconfirmed = fixture(t);
  unconfirmed.existing();
  assert.throws(() => unconfirmed.platform.remove(), /requires --confirm/);
  assert.equal(unconfirmed.calls.length, 0);
  for (const failure of ['name', 'type', 'id']) {
    const f = fixture(t, { confirm: 'demo' });
    f.existing();
    if (failure === 'name') f.data.environments[0].DisplayName = 'shared-environment';
    if (failure === 'type') f.data.environments[0].Type = 'Default';
    if (failure === 'id') f.data.environments[0].EnvironmentId = connectorId;
    assert.throws(() => f.platform.remove(), /unrelated or non-Sandbox/);
    assert.ok(!f.calls.some(call => call[1] === 'admin' && call[2] === 'delete'));
  }
});

test('full cleanup deletes the owned environment, including partial Dataverse provisioning, but retains local backups', t => {
  const f = fixture(t, { confirm: 'demo' });
  f.existing();
  delete f.data.environments[0].OrganizationId;
  f.state.platform.solutionFile = join(f.app.directory, 'real-backup.zip');
  f.platform.remove();
  assert.equal(f.saved().platform.environmentId, undefined);
  assert.equal(f.saved().platform.federation, undefined);
  assert.equal(f.saved().platform.solutionFile, f.state.platform.solutionFile);
});

test('cleanup does not report success while the environment remains', t => {
  const f = fixture(t, { confirm: 'demo' });
  f.existing();
  f.data.refuseDelete = true;
  assert.throws(() => f.platform.remove(), /still exists/);
  assert.equal(f.saved().platform.environmentId, environmentId);
});

test('real solution capture is reused on a cold restore without fabricating a package', t => {
  const f = fixture(t, { confirm: 'demo' });
  f.existing();
  mkdirSync(join(f.app.directory, 'platform'), { recursive: true });
  f.platform.capture();
  f.platform.remove();
  const archive = f.saved().platform.solutionFile;
  assert.equal(f.platform.up(), false);
  const imported = f.calls.find(call => call[1] === 'solution' && call[2] === 'import');
  assert.ok(imported.includes(archive));
  assert.ok(!f.calls.some(call => call[1] === 'copilot' && call[2] === 'init'));
});

test('combined teardown supports deliberate platform retention and defaults to deleting it before Azure', async t => {
  const retained = fixture(t, { confirm: 'demo', 'keep-platform': true });
  retained.existing();
  await retained.platform.stop();
  assert.equal(retained.saved().platform.environmentId, environmentId);
  assert.ok(retained.calls.some(call => call[0] === 'destroy'));
  assert.ok(!retained.calls.some(call => call[1] === 'admin' && call[2] === 'delete'));
  const full = fixture(t, { confirm: 'demo' });
  full.existing();
  await full.platform.stop();
  assert.ok(full.calls.findIndex(call => call[1] === 'admin' && call[2] === 'delete')
    < full.calls.findIndex(call => call[0] === 'destroy'));
});

test('combined start orders consent, workload, HTTPS verification, and connector sync and stops on failure', async t => {
  const f = fixture(t);
  f.existing();
  await f.platform.start();
  const sequence = f.calls.filter(call => ['deploy', 'consent', 'workload', 'verify', 'federation'].includes(call[0]));
  assert.deepEqual(sequence.map(call => call[0]), ['deploy', 'consent', 'workload', 'verify', 'federation']);
  const failed = fixture(t);
  failed.existing();
  failed.app.workload = async () => { throw new Error('Workload failed'); };
  await assert.rejects(failed.platform.start(), /Workload failed/);
  assert.ok(!failed.calls.some(call => call[0] === 'verify' || call[1] === 'connector'));
});
