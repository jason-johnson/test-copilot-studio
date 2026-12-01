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
schema, lifecycle, and pinned-container smoke checks pass. The user has deployed
Azure/AKS and verified trusted HTTPS; the assistant has made no cloud changes.
Power Platform provisioning, real OBO, tenant policies, and two-user isolation still need
cloud acceptance testing. See the [validation evidence](docs/VALIDATION.md).

- [Plan and cloud acceptance tracker](PLAN.md)
- [Deployment, Copilot Studio setup, testing, and teardown runbook](docs/RUNBOOK.md)

Power Platform provisioning is scripted too: `platform-up` creates a dedicated
Sandbox with Dataverse, a draft agent, and the OBO connector. After one-time
managed-identity/tool setup and user sign-in, `up` refreshes the Azure backend
and saved connector configuration. Use `down --keep-platform` for fast repeat
demos or `down` for full cleanup of both platforms. See the runbook for CLI
installation, authentication, ownership checks, cold-restore limits, and the
remaining first-time gates. Provisioning is locally mocked, not tenant-verified.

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
