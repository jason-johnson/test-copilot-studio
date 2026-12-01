import { parseArgs } from 'node:util';
import { join } from 'node:path';
import { render, runtime, sampleState, root } from './lib.mjs';
import { platformRuntime } from './platform.mjs';

const help = `Usage: npm run demo -- <command> [options]

Local: render --sample, help
Read-only cloud: preflight, verify (HTTPS checks only; see runbook for OBO)
Cloud changes, USER RUN ONLY: deploy, identity, consent, workload, connector, destroy
Power Platform: platform-login, platform-up, platform-link, platform-sync, platform-export, platform-down
Combined: up (Azure + trusted workload + Power Platform), down (both platforms)

Common: --name copilotmcp --subscription <UUID> --tenant <UUID>
Deploy: --location eastus2 --email <contact> [--user-a <object-id> --user-b <object-id>]
        [--vm-size Standard_D4s_v6 --nodes 2]
        Existing-stack updates also require --confirm <exact-demo-name>
Workload: --production (otherwise use untrusted ACME staging first)
Connector: --redirect-uri <https-uri> --issuer <https-issuer> --subject <value> --audience <value>
Destroy: --confirm <exact-demo-name> (review stack resources and .demo/<name>/state.json first)
Platform: --platform-macro-region north-america (US or Canada in MacroRegion mode)
          [--solution-file <real-export.zip> --settings-file <settings.json>]
          --platform-region is retained for legacy state compatibility, not sent to PAC
          platform-login [--device-code]; platform-up [--retry-create after inspection]
          platform-link uses the same federation flags as connector
          down --keep-platform keeps Dataverse/agent/connector for the next Azure rebuild

No command runs automatically after npm install. All state is ignored under .demo/<name>.
Use az login and az account set to select the deployment tenant first.
`;

try {
  const strings = ['name', 'subscription', 'tenant', 'location', 'email', 'user-a', 'user-b',
    'vm-size', 'nodes', 'redirect-uri', 'issuer', 'subject', 'audience', 'confirm',
    'platform-region', 'platform-macro-region', 'solution-file', 'settings-file'];
  const parsed = parseArgs({
    allowPositionals: true, strict: true,
    options: {
      ...Object.fromEntries(strings.map(key => [key, { type: 'string' }])),
      ...Object.fromEntries(['production', 'sample', 'help', 'device-code', 'retry-create', 'keep-platform']
        .map(key => [key, { type: 'boolean' }])),
    },
  });
  const [command = 'help', ...extra] = parsed.positionals;
  const options = { name: 'copilotmcp', ...parsed.values };
  if (extra.length) throw new Error('Unexpected positional arguments.');
  if (command === 'help' || options.help) {
    console.log(help);
  } else if (command === 'render' && options.sample) {
    render(sampleState(), join(root, '.demo/sample'));
    console.log('Sample manifests rendered locally to .demo/sample; no CLI authentication or cloud calls used.');
  } else {
    const app = runtime({ ...options, production: command === 'up' || options.production });
    const platform = platformRuntime(options, app);
    if (command === 'render') {
      if (options.production) app.state.production = true;
      render(app.state, app.directory);
    } else if (command === 'identity') {
      app.connect();
      app.identity();
      render(app.state, app.directory);
    } else if (command.startsWith('platform-')) {
      const action = { login: 'login', up: 'up', link: 'link', sync: 'sync', export: 'capture', down: 'remove' }[command.slice(9)];
      if (!action) throw new Error(`Unknown command: ${command}`);
      await platform[action]();
    } else if (command === 'up') {
      await platform.start();
    } else if (command === 'down') {
      await platform.stop();
    } else if (['preflight', 'deploy', 'consent', 'workload', 'connector', 'verify', 'destroy'].includes(command)) {
      await app[command]();
    } else {
      throw new Error(`Unknown command: ${command}\n${help}`);
    }
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
