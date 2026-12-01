import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { get } from 'node:http';
import { createInterface } from 'node:readline';
import { loadAll } from 'js-yaml';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { root, run, sampleState, template, validateMetadata, versions } from './lib.mjs';

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const name = `azure-mcp-local-${process.pid}`;
let httpStarted = false;
let stdio;
try {
  const documents = loadAll(template(readFileSync(join(root, 'k8s/workload.yaml'), 'utf8'), {
    SERVER_CLIENT_ID: sampleState().server.appId,
    TENANT_ID: sampleState().tenant, MCP_IMAGE: versions.mcpImage,
  }));
  const spec = documents.find(document => document.kind === 'Deployment').spec.template.spec;
  const container = spec.containers[0];
  const env = container.env.flatMap(item => ['--env', `${item.name}=${item.value}`]);
  run('docker', ['run', '--detach', '--name', name, '--read-only', '--cap-drop', 'ALL',
    '--security-opt', 'no-new-privileges', '--user', `${spec.securityContext.runAsUser}:${spec.securityContext.runAsGroup}`,
    '--tmpfs', '/tmp:rw,nosuid,size=256m', '-p', '127.0.0.1::8080',
    ...env, versions.mcpImage, ...container.args]);
  httpStarted = true;
  const inspection = JSON.parse(run('docker', ['inspect', name]))[0];
  const bindings = inspection.NetworkSettings.Ports['8080/tcp'];
  if (!bindings?.length) throw new Error(`Container ${inspection.State.Status}; exit ${inspection.State.ExitCode}; no port binding:\n${run('docker', ['logs', name], { combinedOutput: true })}`);
  const url = `http://127.0.0.1:${bindings[0].HostPort}/`;
  let ready = false;
  for (let attempt = 0; attempt < 60; attempt++) {
    try {
      const response = await fetch(url, {
        method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(1000),
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
      });
      if (response.status === 401) { await response.body?.cancel(); ready = true; break; }
      await response.body?.cancel();
    } catch (error) {
      if (!['ECONNREFUSED', 'ECONNRESET', 'UND_ERR_SOCKET'].includes(error.cause?.code) && error.name !== 'TimeoutError') throw error;
    }
    await delay(500);
  }
  if (!ready) throw new Error(`Container did not become ready:\n${run('docker', ['logs', name], { combinedOutput: true })}`);
  for (const token of ['', 'not-a-token']) {
    const response = await fetch(url, {
      method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(10000),
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
    });
    assert.equal(response.status, 401);
    await response.body?.cancel();
  }
  const metadataText = await new Promise((resolve, reject) => {
    const request = get(`${url}.well-known/oauth-protected-resource`, {
      headers: { 'X-Forwarded-Proto': 'https', Host: sampleState().outputs.fqdn },
    }, response => {
      if (response.statusCode !== 200) {
        response.resume();
        reject(new Error(`Metadata returned HTTP ${response.statusCode}.`));
        return;
      }
      let text = '';
      response.setEncoding('utf8');
      response.on('data', chunk => { text += chunk; });
      response.on('end', () => resolve(text));
      response.on('error', reject);
    });
    request.setTimeout(10000, () => request.destroy(new Error('Metadata request timed out.')));
    request.on('error', reject);
  });
  const metadata = JSON.parse(metadataText);
  validateMetadata(metadata, `https://${sampleState().outputs.fqdn}/`, sampleState().tenant);
  console.log('PASS: pinned image starts non-root/read-only; HTTP rejects missing/invalid tokens; proxy metadata is HTTPS.');

  // Discovery only, no Azure credentials mounted and no container network.
  stdio = spawn('docker', ['run', '--rm', '--network', 'none', '-i',
    '--env', 'AZURE_MCP_COLLECT_TELEMETRY=false', versions.mcpImage,
    '--mode', 'all', '--namespace', 'storage', '--read-only', '--disable-proxy-tools', '--disable-caching'],
  { stdio: ['pipe', 'pipe', 'pipe'] });
  let stderr = '';
  stdio.stderr.on('data', chunk => { stderr += chunk; });
  const pending = new Map();
  const lines = createInterface({ input: stdio.stdout });
  lines.on('line', line => {
    const message = JSON.parse(line);
    if (pending.has(message.id)) {
      pending.get(message.id)(message);
      pending.delete(message.id);
    }
  });
  const rpc = (id, method, params) => new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error(`MCP ${method} timed out: ${stderr}`)), 30000);
    pending.set(id, response => { clearTimeout(timeout); resolve(response); });
    stdio.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
  });
  const initialized = await rpc(1, 'initialize', {
    protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'local-validation', version: '1.0' },
  });
  assert.ok(initialized.result, JSON.stringify(initialized.error));
  stdio.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
  const response = await rpc(2, 'tools/list', {});
  assert.ok(response.result, JSON.stringify(response.error));
  const tools = response.result.tools;
  assert.ok(tools.length > 0);
  for (const tool of tools) {
    assert.ok(tool.name.startsWith('storage_'), `Unexpected namespace: ${tool.name}`);
    assert.equal(tool.annotations?.readOnlyHint, true, `${tool.name} is not annotated read-only.`);
  }
  assert.ok(tools.some(tool => tool.name === 'storage_account_get'));
  assert.ok(tools.some(tool => tool.name === 'storage_blob_container_get'));
  console.log(`PASS: MCP initialize/tools/list expose ${tools.length} read-only Storage tools offline.`);
} catch (error) {
  console.error(error.stack);
  if (error.cause) console.error(error.cause);
  if (httpStarted) console.error(run('docker', ['logs', name], { combinedOutput: true }));
  process.exitCode = 1;
} finally {
  if (stdio) {
    const closed = once(stdio, 'close');
    stdio.stdin.end();
    await Promise.race([closed, delay(5000)]);
    if (stdio.exitCode === null) {
      stdio.kill('SIGTERM');
      await closed;
    }
  }
  if (httpStarted) run('docker', ['rm', '--force', name]);
}
