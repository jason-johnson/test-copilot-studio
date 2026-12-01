import { parseArgs } from 'node:util';
import { join } from 'node:path';
import { render, runtime, sampleState, root } from './lib.mjs';

const help = `Usage: npm run demo -- <command> [options]

Local: render --sample, help
Read-only cloud: preflight, verify (HTTPS checks only; see runbook for OBO)
Cloud changes, USER RUN ONLY: deploy, identity, consent, workload, connector, destroy

Common: --name copilotmcp --subscription <UUID> --tenant <UUID>
Deploy: --location eastus2 --email <contact> [--user-a <object-id> --user-b <object-id>]
        [--vm-size Standard_D4s_v6 --nodes 2]
        Existing-stack updates also require --confirm <exact-demo-name>
Workload: --production (otherwise use untrusted ACME staging first)
Connector: --redirect-uri <https-uri> --issuer <https-issuer> --subject <value> --audience <value>
Destroy: --confirm <exact-demo-name> (review stack resources and .demo/<name>/state.json first)

No command runs automatically after npm install. All state is ignored under .demo/<name>.
Use az login and az account set to select the deployment tenant first.
`;

try {
  const strings = ['name', 'subscription', 'tenant', 'location', 'email', 'user-a', 'user-b',
    'vm-size', 'nodes', 'redirect-uri', 'issuer', 'subject', 'audience', 'confirm'];
  const parsed = parseArgs({
    allowPositionals: true, strict: true,
    options: {
      ...Object.fromEntries(strings.map(key => [key, { type: 'string' }])),
      production: { type: 'boolean' }, sample: { type: 'boolean' }, help: { type: 'boolean' },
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
    const app = runtime(options);
    if (command === 'render') {
      if (options.production) app.state.production = true;
      render(app.state, app.directory);
    } else if (command === 'identity') {
      app.connect();
      app.identity();
      render(app.state, app.directory);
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
