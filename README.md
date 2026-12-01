# test-copilot-studio
Various Copilot Studio tests

## Azure MCP on AKS with Copilot Studio OBO

An on-demand, read-only Storage demo using:

- Bicep subscription deployment stacks for disposable East US 2 infrastructure.
- The official Azure MCP container, pinned by digest, with delegated OBO.
- Direct AKS service-account federation as the server credential (no secret).
- An Azure-provided public hostname and automated TLS; no custom DNS.
- A Power Platform custom connector with per-user connections and managed identity.

**Status: locally validated and ready for user-run deployment.** Bicep, chart,
schema, lifecycle, and pinned-container smoke checks pass. No cloud resources
have been deployed; real OBO, tenant policies, and two-user isolation still need
cloud acceptance testing. See the [validation evidence](docs/VALIDATION.md).

- [Plan and cloud acceptance tracker](PLAN.md)
- [Deployment, Copilot Studio setup, testing, and teardown runbook](docs/RUNBOOK.md)

Install and run the complete local checks:

```sh
npm ci
npm run validate
npm run smoke
```

Without Docker, run the explicitly limited static checks and sample rendering:

```sh
npm run validate:static
npm run demo -- render --sample
```

No command deploys on installation or test. Cloud changes require explicitly
running the commands documented in the runbook. Do not commit generated
`.demo` state, kubeconfig, contact information, user IDs, or credentials.
