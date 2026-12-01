import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadAll } from 'js-yaml';

export const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const versions = JSON.parse(readFileSync(join(root, 'config/versions.json'), 'utf8'));
export const namespace = 'azure-mcp';
export const scopeId = 'c5835d92-2f75-4d85-bb37-04f81f034c92';
export const armPermission = {
  resourceAppId: '797f4846-ba00-4fd7-ba43-dac1f8f63013',
  resourceAccess: [{ id: '41094075-9dad-400e-a0bd-54e686782033', type: 'Scope' }],
};
export const storagePermission = {
  resourceAppId: 'e406a681-f3d4-42a8-90b6-c2b029497af1',
  resourceAccess: [{ id: '03e0da56-190b-40ad-a80c-ea378c433f7f', type: 'Scope' }],
};

export function run(command, args, { json = false, combinedOutput = false, ...options } = {}) {
  const result = spawnSync(command, args, {
    encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, ...options,
  });
  if (result.error?.code === 'ENOENT') {
    throw new Error(`${command} was not found on PATH. Install the required local tool before retrying; see docs/RUNBOOK.md.`, { cause: result.error });
  }
  if (result.error) throw new Error(`${command}: ${result.error.message}`, { cause: result.error });
  if (result.status !== 0) {
    const diagnostics = result.stderr || result.stdout;
    throw new Error(`${command} failed (${result.status})${diagnostics
      ? `:\n${diagnostics}` : '; no captured output. See terminal output for inherited commands.'}`);
  }
  if (json && result.stdout === null) throw new Error(`${command}: JSON output requires captured stdout.`);
  // Graph PATCH/DELETE and several Azure commands legitimately have no response body.
  const output = `${result.stdout ?? ''}${combinedOutput ? result.stderr ?? '' : ''}`.trim();
  return json ? (output ? JSON.parse(output) : null) : output;
}

export function writeJson(path, data) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const temporary = `${path}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
  renameSync(temporary, path);
}

export function validateOptions(options) {
  if (!/^[a-z][a-z0-9]{2,17}$/.test(options.name)) {
    throw new Error('--name must be 3-18 lowercase alphanumeric characters, starting with a letter.');
  }
  if (options.location && !/^[a-z0-9]+$/.test(options.location)) throw new Error('Invalid --location.');
  for (const key of ['user-a', 'user-b', 'subscription', 'tenant']) {
    if (options[key] && !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(options[key])) {
      throw new Error(`--${key} must be an object/subscription/tenant UUID.`);
    }
  }
  if (options['user-a'] && options['user-a'] === options['user-b']) {
    throw new Error('Select different users for the permission-isolation demonstration.');
  }
  if (options.email && !/^[^\s@"\\]+@[^\s@"\\]+\.[^\s@"\\]+$/.test(options.email)) {
    throw new Error('Invalid --email.');
  }
  if (options.nodes && !/^[2-3]$/.test(options.nodes)) throw new Error('--nodes must be 2-3 for the system pool.');
}

export function assertTarget(state, account) {
  if (account.environmentName !== 'AzureCloud') throw new Error('This demo currently supports Azure public cloud only.');
  if (state.subscription && state.subscription !== account.id) throw new Error('Subscription differs from saved state.');
  if (state.tenant && state.tenant !== account.tenantId) throw new Error('Tenant differs from saved state.');
  if (state.sample) throw new Error('Sample state cannot be used for cloud operations.');
}

export function serverAppBody(name, owner) {
  return {
    displayName: `${name}-mcp-server`,
    signInAudience: 'AzureADMyOrg',
    tags: [owner],
    api: {
      requestedAccessTokenVersion: 2,
      oauth2PermissionScopes: [{
        id: scopeId, value: 'Mcp.Tools.ReadWrite', type: 'User', isEnabled: true,
        adminConsentDisplayName: 'Use Azure MCP tools',
        adminConsentDescription: 'Call Azure MCP using the signed-in user permissions.',
        userConsentDisplayName: 'Use Azure MCP tools',
        userConsentDescription: 'Call Azure MCP on your behalf.',
      }],
    },
    requiredResourceAccess: [armPermission, storagePermission],
  };
}

export function federation(issuer) {
  if (!issuer.startsWith('https://')) throw new Error('OIDC issuer must be HTTPS.');
  return {
    name: 'aks-azure-mcp',
    issuer,
    subject: `system:serviceaccount:${namespace}:${namespace}`,
    audiences: ['api://AzureADTokenExchange'],
    description: 'Projected AKS service-account assertion for the MCP server OBO credential.',
  };
}

export function template(text, values) {
  return text.replace(/\$\{([A-Z_]+)\}/g, (_, key) => {
    if (typeof values[key] !== 'string' || !values[key]) throw new Error(`Missing template value: ${key}`);
    return JSON.stringify(values[key]).slice(1, -1);
  });
}

export function validateMetadata(metadata, endpoint, tenant) {
  const expected = new URL(endpoint);
  const resource = new URL(metadata.resource);
  const expectedIssuer = `https://login.microsoftonline.com/${tenant}/v2.0`;
  if (resource.origin !== expected.origin || resource.pathname !== expected.pathname
    || resource.search || resource.hash
    || !metadata.authorization_servers?.some(issuer => issuer.replace(/\/$/, '') === expectedIssuer)) {
    throw new Error(`External OAuth metadata does not match endpoint/tenant: ${JSON.stringify({
      resource: metadata.resource, authorization_servers: metadata.authorization_servers,
    })}`);
  }
}

export function certificateReady(certificate, issuer) {
  return certificate.spec?.issuerRef?.name === issuer
    && certificate.status?.conditions?.some(condition => condition.type === 'Ready'
      && condition.status === 'True'
      && condition.observedGeneration === certificate.metadata.generation) === true;
}

export function render(state, directory) {
  const required = ['tenant', 'server', 'client', 'outputs', 'email'];
  for (const key of required) if (!state[key]) throw new Error(`State missing ${key}; deploy/configure identity first.`);
  const values = {
    TENANT_ID: state.tenant,
    SERVER_CLIENT_ID: state.server.appId,
    FQDN: state.outputs.fqdn,
    RESOURCE_GROUP: state.outputs.resourceGroup,
    PUBLIC_IP_NAME: state.outputs.publicIpName,
    MCP_IMAGE: versions.mcpImage,
    EMAIL: state.email,
    ISSUER_NAME: state.production ? 'azure-mcp-production' : 'azure-mcp-staging',
    ACME_SERVER: state.production
      ? 'https://acme-v02.api.letsencrypt.org/directory'
      : 'https://acme-staging-v02.api.letsencrypt.org/directory',
  };
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  for (const [source, target] of [
    ['k8s/workload.yaml', 'workload.yaml'],
    ['k8s/https.yaml', 'https.yaml'],
    ['k8s/traefik-values.yaml', 'traefik-values.yaml'],
    ['connector/openapi.yaml', 'connector.yaml'],
  ]) {
    const text = template(readFileSync(join(root, source), 'utf8'), values);
    loadAll(text, undefined, { filename: source });
    writeFileSync(join(directory, target), text, { mode: 0o600 });
  }
  writeJson(join(directory, 'connector-settings.json'), {
    host: values.FQDN,
    tenantId: state.tenant,
    clientId: state.client.appId,
    resourceUrl: state.server.appId,
    scope: `${state.server.appId}/.default`,
    identityProvider: 'Azure Active Directory',
    authenticationType: 'OAuth 2.0',
    enableOnBehalfOfLogin: true,
    credential: 'Use managed identity; add the generated issuer/subject/audience to the client app.',
  });
}

export function sampleState() {
  return {
    sample: true, name: 'sample',
    subscription: '11111111-1111-4111-8111-111111111111',
    tenant: '22222222-2222-4222-8222-222222222222',
    server: { id: '33333333-3333-4333-8333-333333333333', appId: '44444444-4444-4444-8444-444444444444' },
    client: { id: '55555555-5555-4555-8555-555555555555', appId: '66666666-6666-4666-8666-666666666666' },
    email: 'operator@example.com', production: false,
    outputs: {
      resourceGroup: 'sample-infra', aksName: 'sample',
      publicIpName: 'sample-ingress',
      fqdn: 'sample.eastus2.cloudapp.azure.com',
      oidcIssuer: 'https://eastus2.oic.prod-aks.azure.com/tenant/cluster/',
      nodeResourceGroup: 'sample-nodes',
      fixtureA: { resourceGroup: 'sample-a', account: 'stsamplea' },
      fixtureB: { resourceGroup: 'sample-b', account: 'stsampleb' },
    },
  };
}

export function runtime(options, execute = run) {
  validateOptions(options);
  const directory = resolve(root, '.demo', options.name);
  const statePath = join(directory, 'state.json');
  const state = existsSync(statePath) ? JSON.parse(readFileSync(statePath, 'utf8')) : { name: options.name };
  const save = () => writeJson(statePath, state);
  const az = (...args) => execute('az', [...args, '--output', 'json', '--only-show-errors'], { json: true });
  const resource = (...args) => az(...args, '--subscription', state.subscription);
  function connect() {
    const account = az('account', 'show', ...(options.subscription ? ['--subscription', options.subscription] : []));
    assertTarget(state, account);
    if (options.tenant && account.tenantId !== options.tenant) throw new Error('--tenant does not match the selected subscription.');
    // Graph commands use the CLI's current tenant, not a resource-command subscription override.
    const current = az('account', 'show');
    if (current.tenantId !== account.tenantId) {
      throw new Error('Run az login/az account set for the target tenant before running this command.');
    }
    state.subscription = account.id;
    state.tenant = account.tenantId;
    state.owner = `copilot-mcp-demo:${account.id}:${state.name}`;
    console.log(`Target: subscription ${state.subscription}; tenant ${state.tenant}; stack ${state.name}`);
    return account;
  }
  function graph(method, path, body) {
    const args = ['rest', '--method', method, '--url', `https://graph.microsoft.com/v1.0/${path}`];
    if (body) {
      const file = join(directory, 'graph-body.json');
      writeJson(file, body);
      args.push('--body', `@${file}`, '--headers', 'Content-Type=application/json');
    }
    return az(...args);
  }
  function pages(path) {
    const result = graph('GET', path);
    if (result['@odata.nextLink']) throw new Error('Unexpected paginated ownership lookup; narrow the query before continuing.');
    return result.value;
  }
  function ownApp(kind, body) {
    const display = `${state.name}-mcp-${kind}`;
    const matches = pages(`applications?$filter=displayName eq '${display}'`);
    if (matches.length > 1) throw new Error(`Ambiguous ${kind} app registrations; resolve duplicate display names before continuing.`);
    let app = matches[0];
    if (app && !app.tags?.includes(state.owner)) throw new Error(`Refusing to adopt unrelated app ${display}.`);
    if (!app) app = graph('POST', 'applications', body);
    if (state[kind] && state[kind].id !== app.id) throw new Error(`Saved ${kind} app ID differs from owned registration.`);
    state[kind] = { id: app.id, appId: app.appId };
    save();
    const principals = pages(`servicePrincipals?$filter=appId eq '${app.appId}'`);
    if (!principals.length) graph('POST', 'servicePrincipals', { appId: app.appId, tags: [state.owner] });
    return app;
  }
  function upsertFederation(appId, body) {
    const credentials = pages(`applications/${appId}/federatedIdentityCredentials`);
    const existing = credentials.find(item => item.name === body.name);
    graph(existing ? 'PATCH' : 'POST',
      `applications/${appId}/federatedIdentityCredentials${existing ? `/${existing.id}` : ''}`, body);
  }
  function kube(...args) {
    return execute('kubectl', ['--kubeconfig', join(directory, 'kubeconfig'), ...args]);
  }
  function kubeCredentials() {
    resource('aks', 'get-credentials', '--resource-group', state.outputs.resourceGroup,
      '--name', state.outputs.aksName, '--admin', '--file', join(directory, 'kubeconfig'), '--overwrite-existing');
  }
  function helm(...args) {
    return execute('helm', [...args, '--kubeconfig', join(directory, 'kubeconfig')]);
  }
  async function deploy() {
    connect();
    for (const key of ['location', 'email', 'user-a', 'user-b', 'vm-size', 'nodes']) {
      if (options[key]) state[key] = options[key];
    }
    if (!state.email) throw new Error('Pass --email for certificate registration.');
    if (options.production) state.production = true;
    state.location ??= 'eastus2';
    save();
    for (const suffix of ['infra', 'a', 'b']) {
      const name = `${state.name}-${suffix}`;
      if (resource('group', 'exists', '--name', name)) {
        const group = resource('group', 'show', '--name', name);
        if (group.tags?.project !== 'copilot-studio-aks-obo' || group.tags?.demo !== state.name) {
          throw new Error(`Refusing to deploy into unrelated resource group ${name}.`);
        }
      }
    }
    const stack = resource('stack', 'sub', 'list').find(item => item.name === state.name);
    if (stack && stack.tags?.owner !== state.owner) throw new Error('Refusing to overwrite an unrelated deployment stack.');
    if (stack && options.confirm !== state.name) {
      throw new Error(`Updating a stack can delete removed resources; review it and pass --confirm ${state.name}.`);
    }
    const result = resource('stack', 'sub', 'create', '--name', state.name, '--location', state.location,
      '--template-file', join(root, 'infra/main.bicep'), '--action-on-unmanage', 'deleteAll',
      '--deny-settings-mode', 'none', '--yes', '--tags', `owner=${state.owner}`,
      '--parameters', `name=${state.name}`, `location=${state.location}`, `userA=${state['user-a'] ?? ''}`,
      `userB=${state['user-b'] ?? ''}`, `vmSize=${state['vm-size'] ?? 'Standard_D4s_v6'}`, `nodeCount=${state.nodes ?? '2'}`);
    if (!result.outputs) throw new Error('Deployment stack response has no outputs; inspect the stack before continuing.');
    state.outputs = Object.fromEntries(Object.entries(result.outputs).map(([key, value]) => [key, value.value]));
    save();
    identity();
    render(state, directory);
    console.log(`Infrastructure and identity configured. Review ${directory}; grant consent, then run workload.`);
  }
  function identity() {
    if (!state.outputs) throw new Error('Deploy infrastructure first.');
    const client = ownApp('client', {
      displayName: `${state.name}-mcp-client`, signInAudience: 'AzureADMyOrg', tags: [state.owner],
    });
    const body = serverAppBody(state.name, state.owner);
    body.api.preAuthorizedApplications = [{ appId: client.appId, delegatedPermissionIds: [scopeId] }];
    const server = ownApp('server', body);
    graph('PATCH', `applications/${server.id}`, {
      ...body, identifierUris: [`api://${server.appId}`],
    });
    graph('PATCH', `applications/${client.id}`, {
      requiredResourceAccess: [{
        resourceAppId: server.appId, resourceAccess: [{ id: scopeId, type: 'Scope' }],
      }],
    });
    upsertFederation(server.id, federation(state.outputs.oidcIssuer));
    console.log('Secretless server app federation configured. No credentials or demo-data roles were assigned to the server.');
  }
  function consent() {
    connect();
    if (!state.server || !state.client) throw new Error('Configure identity first.');
    for (const app of [state.server, state.client]) az('ad', 'app', 'permission', 'admin-consent', '--id', app.appId);
    console.log('Admin consent granted. This does not grant users Azure RBAC.');
  }
  function connector(settings = options) {
    connect();
    const keys = ['redirect-uri', 'issuer', 'subject', 'audience'];
    for (const key of keys) if (!settings[key]) throw new Error(`connector requires --${key} copied from Power Apps.`);
    for (const key of ['redirect-uri', 'issuer']) {
      if (new URL(settings[key]).protocol !== 'https:') throw new Error(`--${key} must be HTTPS.`);
    }
    const app = graph('GET', `applications/${state.client.id}`);
    if (!app.tags?.includes(state.owner)) throw new Error('Connector client app ownership mismatch.');
    graph('PATCH', `applications/${state.client.id}`, {
      web: { redirectUris: [...new Set([...(app.web?.redirectUris ?? []), settings['redirect-uri']])] },
    });
    upsertFederation(state.client.id, {
      name: 'power-platform-connector', issuer: settings.issuer, subject: settings.subject,
      audiences: [settings.audience],
    });
    console.log('Connector callback and secretless federation configured.');
  }
  async function workload() {
    execute('helm', ['version', '--short']);
    execute('kubectl', ['version', '--client', '--output=json']);
    connect();
    if (!state.outputs) throw new Error('Run deploy first.');
    if (options.production) state.production = true;
    if (options.email) state.email = options.email;
    save();
    render(state, directory);
    kubeCredentials();
    helm('upgrade', '--install', 'traefik', 'traefik', '--repo', 'https://traefik.github.io/charts',
      '--version', versions.traefikChart, '--namespace', 'ingress', '--create-namespace',
      '--values', join(directory, 'traefik-values.yaml'), '--wait', '--timeout', '10m');
    helm('upgrade', '--install', 'cert-manager', 'cert-manager', '--repo', 'https://charts.jetstack.io',
      '--version', versions.certManagerChart, '--namespace', 'cert-manager', '--create-namespace',
      '--set', 'crds.enabled=true', '--wait', '--timeout', '10m');
    kube('apply', '-f', join(directory, 'workload.yaml'));
    kube('rollout', 'status', 'deployment/azure-mcp', '-n', namespace, '--timeout=300s');
    kube('apply', '-f', join(directory, 'https.yaml'));
    const issuer = state.production ? 'azure-mcp-production' : 'azure-mcp-staging';
    let ready = false;
    for (let attempt = 0; attempt < 120; attempt++) {
      const certificate = JSON.parse(kube('get', 'certificate', 'azure-mcp', '-n', namespace, '-o', 'json'));
      if (certificateReady(certificate, issuer)) { ready = true; break; }
      await new Promise(resolve => setTimeout(resolve, 5000));
    }
    if (!ready) throw new Error(`Certificate did not become ready for the current ${issuer} generation within 600s.`);
    console.log(`Certificate ready (${state.production ? 'trusted production CA' : 'STAGING: not trusted by Copilot Studio'}).`);
    console.log(`Endpoint: https://${state.outputs.fqdn}/`);
  }
  async function verify() {
    connect();
    if (!state.production) throw new Error('Promote the certificate with workload --production before HTTPS verification.');
    const url = `https://${state.outputs.fqdn}/`;
    for (const token of ['', 'not-a-token']) {
      const response = await fetch(url, {
        method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(30000),
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
      });
      if (response.status !== 401) throw new Error(`Expected 401 for invalid/missing auth; received ${response.status}.`);
      await response.body?.cancel();
    }
    const response = await fetch(`${url}.well-known/oauth-protected-resource`, { signal: AbortSignal.timeout(30000) });
    if (!response.ok) throw new Error(`Protected resource metadata HTTP ${response.status}.`);
    const metadata = await response.json();
    validateMetadata(metadata, url, state.tenant);
    console.log('Trusted HTTPS, invalid/missing-token rejection, and external OAuth metadata passed.');
    console.log('Delegated OBO and two-user authorization tests remain manual: see docs/RUNBOOK.md.');
  }
  async function destroy() {
    connect();
    if (options.confirm !== state.name) throw new Error(`Deletion requires --confirm ${state.name}; review state and owned resources first.`);
    const stack = resource('stack', 'sub', 'list').find(item => item.name === state.name);
    if (stack) {
      if (stack.tags?.owner !== state.owner) throw new Error('Deployment stack ownership mismatch; refusing deletion.');
      console.log(JSON.stringify(stack.resources, null, 2));
      resource('stack', 'sub', 'delete', '--name', state.name, '--action-on-unmanage', 'deleteAll', '--yes');
    }
    const groups = resource('group', 'list');
    const remaining = groups.filter(group => group.name === state.outputs?.nodeResourceGroup
      || [`${state.name}-infra`, `${state.name}-a`, `${state.name}-b`].includes(group.name));
    if (remaining.length) throw new Error(`Resource groups remain; investigate before continuing: ${remaining.map(g => g.name).join(', ')}`);
    for (const kind of ['client', 'server']) {
      // Reconcile by tagged display name as well as saved ID to recover a lost POST response.
      const apps = pages(`applications?$filter=displayName eq '${state.name}-mcp-${kind}'`);
      for (const app of apps) {
        if (!app.tags?.includes(state.owner)) throw new Error(`Refusing to delete unrelated ${kind} app.`);
        if (state[kind] && state[kind].id !== app.id) throw new Error('App ID mismatch; resolve before deletion.');
        for (const principal of pages(`servicePrincipals?$filter=appId eq '${app.appId}'`)) {
          graph('DELETE', `servicePrincipals/${principal.id}`);
        }
        graph('DELETE', `applications/${app.id}`);
      }
    }
    state.destroyed = true;
    delete state.outputs;
    delete state.server;
    delete state.client;
    save();
    console.log('Azure stack and owned Entra apps removed. Power Platform cleanup is separate: use down/platform-down for script-owned environments; clean up separately managed environments manually.');
    console.log('State retained for audit. Local kubeconfig and generated artifacts are under the ignored .demo directory.');
  }
  function preflight() {
    connect();
    const location = options.location ?? state.location ?? 'eastus2';
    for (const provider of ['Microsoft.ContainerService', 'Microsoft.Network', 'Microsoft.Storage',
      'Microsoft.ManagedIdentity', 'Microsoft.OperationalInsights']) {
      const entry = resource('provider', 'show', '--namespace', provider);
      if (entry.registrationState !== 'Registered') throw new Error(`User must register ${provider} before deployment.`);
    }
    console.log(JSON.stringify(resource('vm', 'list-usage', '--location', location), null, 2));
    console.log(JSON.stringify(resource('aks', 'get-versions', '--location', location), null, 2));
    console.log('Review regional quota/SKU availability and effective deployment/RBAC/Entra permissions. No resources were changed.');
  }
  return { state, directory, connect, deploy, identity, consent, connector, workload, verify, destroy, preflight, save };
}

