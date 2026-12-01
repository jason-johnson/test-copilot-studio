# test-copilot-studio
Various Copilot Studio tests

## Azure MCP on AKS with Copilot Studio OBO

An on-demand, read-only Storage demo using:

- Bicep subscription deployment stacks for disposable East US 2 infrastructure.
- The official Azure MCP container, pinned by digest, with delegated OBO.
- Direct AKS service-account federation as the server credential (no secret).
- An Azure-provided public hostname and automated TLS; no custom DNS.
- A Power Platform custom connector with per-user connections and managed identity.

**Status: implementation in progress, not deployment-ready.** Static checks
pass; local container startup still needs confirmation and additional container
validation is blocked by tool permissions. No cloud resources have been deployed. See the exact
[validation results and resume checklist](docs/VALIDATION.md).

- [Plan and cloud acceptance tracker](PLAN.md)
- [Deployment, Copilot Studio setup, testing, and teardown runbook](docs/RUNBOOK.md)

Local tests (using already installed dependencies):

```sh
npm test
npm run validate:static
npm run demo -- render --sample
```

After resolving the validation blockers:

```sh
npm install
npm run validate
npm run smoke
```

No command deploys on installation or test. Cloud changes require explicitly
running the commands documented in the runbook. Do not commit generated
`.demo` state, kubeconfig, contact information, user IDs, or credentials.
