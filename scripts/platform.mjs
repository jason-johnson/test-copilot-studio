import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, mkdtempSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { load } from 'js-yaml';
import { render, run, versions, writeJson } from './lib.mjs';

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const macroRegions = ['asia-pacific', 'emea', 'eu-efta', 'europe-uk', 'north-america', 'the-americas'];
const instructions = 'Use Azure MCP only for read-only Storage questions in explicit user-supplied scopes. '
  + 'Respect the signed-in user permissions, report actual authorization failures, and never invent tool results.';

function fields(row) {
  if (!row || typeof row !== 'object' || Array.isArray(row)) throw new Error('Invalid PAC list record.');
  return Object.fromEntries(Object.entries(row).map(([key, value]) => [key.toLowerCase(), value]));
}

export function pacTenant(text) {
  const match = text.match(/^\s*Tenant\s*(?:Id)?\s*:\s*([0-9a-f-]{36})\s*$/im);
  if (!match || !uuid.test(match[1])) {
    throw new Error('Cannot verify the PAC tenant from "pac auth who". Use the documented PAC version and English CLI output.');
  }
  return match[1].toLowerCase();
}

export function connectorProperties(state, original) {
  const result = structuredClone(original);
  const auth = result.properties?.connectionParameters?.token?.oAuthSettings;
  if (!auth || auth.identityProvider !== 'aad') throw new Error('Connector must use Microsoft Entra OAuth, not an API key or shared connection.');
  if (auth.clientSecret) throw new Error('Client-secret connectors are not supported. Enable managed identity before linking this demo.');
  auth.clientId = state.client.appId;
  auth.scopes = [`${state.server.appId}/.default`];
  auth.properties = { ...auth.properties, IsFirstParty: 'False', IsOnbehalfofLoginSupported: true,
    AzureActiveDirectoryResourceId: state.server.appId };
  auth.customParameters = {
    ...auth.customParameters,
    loginUri: { value: 'https://login.microsoftonline.com' },
    tenantId: { value: state.tenant }, resourceUri: { value: state.server.appId },
    enableOnbehalfOfLogin: { value: 'true' },
  };
  return result;
}

export function platformRuntime(options, app, execute = run) {
  const { state, directory, save } = app;
  const folder = join(directory, 'platform');
  const profile = `mcp-${options.name}`;
  const solution = `mcp_${options.name}`;
  const pac = (...args) => execute('pac', args, { stdio: 'inherit' });
  const json = (...args) => {
    const output = execute('pac', [...args, '--json']);
    if (!output.trim()) {
      console.log(`PAC ${args[0]} ${args[1]} returned no records.`);
      return [];
    }
    const rows = JSON.parse(output);
    if (!Array.isArray(rows)) throw new Error(`Expected a PAC JSON array from ${args[0]} ${args[1]}. Check the installed CLI version.`);
    return rows.map(fields);
  };
  function tools() {
    const output = execute('pac', []);
    const match = output.match(/Version:\s*(\d+)\.(\d+)\.(\d+)/i);
    const minimum = versions.powerPlatformCli.split('.').map(Number);
    const actual = match?.slice(1).map(Number);
    const difference = actual?.findIndex((value, index) => value !== minimum[index]);
    if (!actual || (difference !== -1 && actual[difference] < minimum[difference])) {
      throw new Error(`Install Power Platform CLI ${versions.powerPlatformCli} or newer; see docs/RUNBOOK.md.`);
    }
  }
  function preflight() {
    tools();
    app.connect();
    pac('auth', 'select', '--name', profile);
    const tenant = pacTenant(execute('pac', ['auth', 'who']));
    if (tenant !== state.tenant.toLowerCase()) throw new Error('PAC tenant differs from the saved Azure tenant. Run platform-login for the correct tenant.');
    if (state.platform && (state.platform.owner !== state.owner || state.platform.tenant !== state.tenant)) {
      throw new Error('Power Platform ownership/tenant mismatch.');
    }
  }
  function login() {
    tools();
    app.connect();
    execute('pac', ['auth', 'create', '--name', profile,
      ...(options['device-code'] ? ['--deviceCode'] : ['--managedIdentity'])], {
      stdio: 'inherit',
      env: { ...process.env, AZURE_TOKEN_CREDENTIALS: 'AzureCliCredential' },
    });
    preflight();
    console.log(`Power Platform profile ${profile} is authenticated in the deployment tenant.`);
  }
  function settings() {
    if (!state.platform) {
      state.platform = {
        owner: state.owner, tenant: state.tenant, key: randomUUID(),
        region: options['platform-region'] ?? 'unitedstates',
      };
      save();
    }
    if (!uuid.test(state.platform.key)) throw new Error('Invalid Power Platform ownership marker.');
    if (options['platform-region'] && options['platform-region'] !== state.platform.region) {
      throw new Error('Power Platform region differs from saved state; do not move an existing demo implicitly.');
    }
    if (options['platform-macro-region'] && state.platform.macroRegion
      && options['platform-macro-region'] !== state.platform.macroRegion) {
      throw new Error('Power Platform macro-region differs from saved state; do not move an existing demo implicitly.');
    }
    return state.platform;
  }
  function displayName() { return `${state.name}-mcp-demo-${settings().key}`; }
  function environment(requireDatabase = true) {
    const pp = settings();
    const matches = json('admin', 'list').filter(row =>
      row.displayname === displayName() || row.environmentid === pp.environmentId);
    if (matches.length > 1) throw new Error('Ambiguous Power Platform ownership lookup; refusing to mutate environments.');
    const env = matches[0];
    if (!env) return undefined;
    if (env.displayname !== displayName() || env.type !== 'Sandbox'
      || !uuid.test(env.environmentid) || (pp.environmentId && pp.environmentId !== env.environmentid)) {
      throw new Error('Refusing to use an unrelated or non-Sandbox Power Platform environment.');
    }
    if (!requireDatabase) return { id: env.environmentid, hasDatabase: uuid.test(env.organizationid) };
    const url = new URL(env.environmenturl);
    if (url.protocol !== 'https:' || !/^[a-z0-9-]+\.crm\d*\.dynamics\.com$/i.test(url.hostname)
      || url.username || url.password || url.search || url.hash || url.pathname !== '/') {
      throw new Error('Unexpected public-cloud Dataverse URL.');
    }
    if (!uuid.test(env.organizationid)) throw new Error('Environment has no provisioned Dataverse organization; wait for provisioning or inspect its failed operation.');
    return { id: env.environmentid, url: url.origin };
  }
  function owned() {
    const env = environment();
    if (!env || env.id !== state.platform.environmentId) throw new Error('Owned Power Platform environment is absent; run platform-up or inspect its provisioning status.');
    return env;
  }
  function connectorRow(env) {
    const name = `${state.name} Azure MCP ${settings().key.slice(0, 8)}`;
    const matches = json('connector', 'list', '--environment', env.id).filter(row => row.displayname === name);
    if (matches.length > 1) throw new Error('Duplicate demo connectors; inspect them before retrying.');
    if (!matches.length) return undefined;
    const id = matches[0].connectorid ?? matches[0].id;
    if (!uuid.test(id)) throw new Error('PAC connector list did not return a connector GUID.');
    if (state.platform.connectorId && state.platform.connectorId !== id) throw new Error('Saved connector ID differs from the owned connector.');
    return { id, name };
  }
  function definition() {
    render(state, directory);
    const document = load(readFileSync(join(directory, 'connector.yaml'), 'utf8'));
    document.info.title = `${state.name} Azure MCP ${settings().key.slice(0, 8)}`;
    const path = join(folder, 'apiDefinition.json');
    writeJson(path, document);
    return path;
  }
  function agentPackage() {
    const pp = settings();
    if (pp.solutionFile) {
      if (!existsSync(pp.solutionFile)) throw new Error('Saved Power Platform solution archive is missing. Restore your backup before recreating the environment.');
      return pp.solutionFile;
    }
    const source = join(folder, 'agent-source');
    if (!pp.sourceReady) {
      if (existsSync(source) && readdirSync(source).length) {
        throw new Error('Agent scaffold was interrupted. Preserve/inspect platform/agent-source before retrying; no files were overwritten.');
      }
      pac('copilot', 'init', '--name', `${state.name} Azure MCP`, '--publisher-prefix', 'mcp',
        '--schema-name', `mcp_${state.name}`, '--template', 'minimal', '--instructions', instructions,
        '--project-dir', source);
      pp.sourceReady = true;
      save();
    }
    const packages = join(folder, 'packages');
    mkdirSync(packages, { recursive: true, mode: 0o700 });
    execute('pac', ['copilot', 'pack', '--publisher-prefix', 'mcp', '--project-dir', source,
      '--solution-name', solution], { cwd: packages, stdio: 'inherit' });
    const archives = readdirSync(packages).filter(name => name.endsWith('.zip'));
    if (archives.length !== 1) throw new Error('Expected exactly one CLI-generated agent solution archive.');
    return join(packages, archives[0]);
  }
  function up() {
    preflight();
    const pp = settings();
    let env = environment();
    if (!env) {
      if (pp.environmentId) throw new Error('Saved Power Platform environment disappeared; run platform-down to reconcile before recreating.');
      if (pp.createPending && !options['retry-create']) {
        throw new Error('Environment creation was already requested. Inspect Power Platform operations; use --retry-create only after confirming no environment was created.');
      }
      const macroRegion = options['platform-macro-region'] ?? pp.macroRegion
        ?? (pp.region === 'unitedstates' ? 'north-america' : undefined);
      if (!macroRegions.includes(macroRegion)) {
        throw new Error(`Specify --platform-macro-region using one of: ${macroRegions.join(', ')}.`);
      }
      pp.macroRegion = macroRegion;
      pp.createPending = true;
      save();
      pac('admin', 'create', '--name', displayName(), '--type', 'Sandbox', '--region', pp.region,
        '--macro-region', pp.macroRegion,
        '--currency', 'USD', '--language', 'English', '--domain', `${state.name}mcp${pp.key.slice(0, 8)}`);
      env = environment();
      if (!env) throw new Error('Power Platform creation returned without a visible Dataverse environment. Retry after inspecting the provisioning operation.');
    }
    pp.environmentId = env.id;
    pp.url = env.url;
    pp.createPending = false;
    save();
    if (options['solution-file']) {
      const path = resolve(options['solution-file']);
      if (!path.endsWith('.zip') || !existsSync(path)) throw new Error('--solution-file must be an existing real solution ZIP.');
      pp.solutionFile = path;
      pp.agentEnvironmentId = undefined;
      save();
    }
    if (pp.agentEnvironmentId !== env.id) {
      pac('solution', 'import', '--path', agentPackage(), '--environment', env.id,
        ...(options['settings-file'] ? ['--settings-file', resolve(options['settings-file'])] : []));
      pp.agentEnvironmentId = env.id;
      save();
    }
    if (!state.outputs || !state.client || !state.server || !state.email) {
      console.log('Dataverse and draft agent provisioned. Run deploy/identity, then platform-up to configure the MCP connector.');
      return false;
    }
    let row = connectorRow(env);
    if (!row) {
      if (pp.connectorId) throw new Error('Saved connector is absent; inspect the environment before creating a replacement.');
      if (pp.connectorPending && !options['retry-create']) throw new Error('Connector creation was already requested. Inspect it before using --retry-create.');
      const source = join(folder, 'connector-source');
      const template = join(source, 'apiProperties.json');
      if (!existsSync(template)) pac('connector', 'init', '--connection-template', 'OAuthAAD', '--outputDirectory', source);
      const properties = connectorProperties(state, JSON.parse(readFileSync(template, 'utf8')));
      properties.properties.displayName = `${state.name} Azure MCP ${pp.key.slice(0, 8)}`;
      writeJson(join(folder, 'apiProperties.json'), properties);
      pp.connectorPending = true;
      save();
      pac('connector', 'create', '--environment', env.id, '--api-definition-file', definition(),
        '--api-properties-file', join(folder, 'apiProperties.json'), '--solution-unique-name', solution);
      row = connectorRow(env);
      if (!row) throw new Error('Created connector is not visible yet. Retry platform-up after propagation; do not create an unrelated connector.');
    }
    pp.connectorId = row.id;
    pp.connectorPending = false;
    save();
    console.log(`Dataverse: ${env.url}; environment: ${env.id}; agent: mcp_${state.name}`);
    if (pp.federation?.environmentId === env.id) {
      sync(false);
      console.log('Saved connector settings and federation refreshed. User sign-in and real OBO tests remain required.');
      return true;
    }
    console.log('FIRST-TIME SETUP REQUIRED: enable connector managed identity, run platform-link with its generated details, and attach its MCP tool to the draft agent. See docs/RUNBOOK.md.');
    return false;
  }
  function sync(check = true) {
    if (check) preflight();
    const env = owned();
    const pp = settings();
    const row = connectorRow(env);
    if (!row || row.id !== pp.connectorId) throw new Error('Owned connector is absent. Run platform-up first.');
    if (pp.federation?.environmentId !== env.id) throw new Error('Connector federation must be linked for this exact environment; run platform-link.');
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    const download = mkdtempSync(join(folder, 'connector-download-'));
    try {
      pac('connector', 'download', '--environment', env.id, '--connector-id', row.id, '--outputDirectory', download);
      const files = readdirSync(download).filter(name => /^apiproperties\.json$/i.test(name));
      if (files.length !== 1) throw new Error('PAC did not download apiProperties.json; inspect the supported CLI format.');
      const properties = connectorProperties(state, JSON.parse(readFileSync(join(download, files[0]), 'utf8')));
      const path = join(download, 'patched-properties.json');
      writeJson(path, properties);
      pac('connector', 'update', '--environment', env.id, '--connector-id', row.id,
        '--api-definition-file', definition(), '--api-properties-file', path, '--solution-unique-name', solution);
      app.connector(pp.federation);
    } finally {
      rmSync(download, { recursive: true, force: true });
    }
  }
  function link() {
    preflight();
    const env = owned();
    const row = connectorRow(env);
    if (!row || row.id !== state.platform.connectorId) throw new Error('Create the owned connector with platform-up before linking.');
    const federation = Object.fromEntries(['redirect-uri', 'issuer', 'subject', 'audience'].map(key => {
      if (!options[key]) throw new Error(`platform-link requires --${key} from the managed-identity connector.`);
      return [key, options[key]];
    }));
    for (const key of ['redirect-uri', 'issuer']) {
      if (new URL(federation[key]).protocol !== 'https:') throw new Error(`--${key} must be HTTPS.`);
    }
    state.platform.federation = { ...federation, environmentId: env.id };
    save();
    sync(false);
    console.log('Connector federation saved for repeat deployments. Attach this tool to the draft agent once, then run platform-export.');
  }
  function capture() {
    preflight();
    const env = owned();
    if (state.platform.federation?.environmentId !== env.id) throw new Error('Link the managed-identity connector before exporting the demo.');
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    const path = join(folder, `solution-${randomUUID()}.zip`);
    pac('solution', 'export', '--name', solution, '--path', path, '--environment', env.id);
    if (!existsSync(path)) throw new Error('PAC export did not create its solution archive.');
    state.platform.solutionFile = path;
    save();
    console.log('Real agent/connector solution captured in ignored private state. Back it up securely before deleting local state.');
  }
  function remove() {
    if (options.confirm !== state.name) throw new Error(`Power Platform deletion requires --confirm ${state.name}.`);
    if (!state.platform) { console.log('No script-owned Power Platform environment is recorded.'); return; }
    preflight();
    const pp = settings();
    const env = environment(false);
    if (env) {
      if (env.hasDatabase && pp.federation?.environmentId === env.id) capture();
      pac('admin', 'delete', '--environment', env.id);
      if (environment(false)) throw new Error('Power Platform environment still exists; inspect deletion before continuing.');
    }
    for (const key of ['environmentId', 'url', 'agentEnvironmentId', 'connectorId', 'federation', 'createPending', 'connectorPending']) delete pp[key];
    save();
    console.log('Owned Power Platform environment removed (including its agent/connectors/connections). Local solution backups retained.');
  }
  async function start() {
    preflight();
    execute('helm', ['version', '--short']);
    execute('kubectl', ['version', '--client', '--output=json']);
    await app.deploy();
    app.consent();
    await app.workload();
    await app.verify();
    if (!up()) throw new Error('Resources created, but the first-time connector setup is incomplete. Follow docs/RUNBOOK.md before claiming the demo is ready.');
  }
  async function stop() {
    if (options.confirm !== state.name) throw new Error(`Deletion requires --confirm ${state.name}.`);
    if (!options['keep-platform']) remove();
    await app.destroy();
    if (options['keep-platform']) console.log('Power Platform retained intentionally, including Dataverse capacity and user connections. Use platform-down for full cleanup.');
  }
  return { login, preflight, up, sync, link, capture, remove, start, stop };
}
