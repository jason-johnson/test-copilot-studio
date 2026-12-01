# Local validation status

Date: 2026-12-01. **Not deployment-ready yet. No cloud resources were changed.**

## Passed

- Azure CLI selected an enabled subscription and acquired an ARM access token.
  Token contents were not displayed or stored in the repository.
- GitHub CLI authenticated successfully and Git could read the repository remote.
- Installed Bicep CLI 0.49.2 compiled the subscription template and modules
  without diagnostics; separate lint passed.
- Generated connector OpenAPI passed Swagger Parser validation.
- Eleven isolated Node tests passed: rendering/escaping, delegated identity
  contract, target guards, deletion confirmation, unrelated-group rejection,
  idempotent app lookup, saved partial identity state, and failure propagation.
- The pinned MCP container's `--help` and Storage container-read CLI help ran
  without Azure credentials or container networking.
- The image tag/digest and identity-library version were checked against public
  registry metadata and release-tagged source.

## Blocked / failed

1. The HTTP container smoke test exits during startup before exposing port 8080.
   The cause has **not** been established. Do not deploy the workload until the
   startup failure has been diagnosed and the smoke test passes. The intended
   configuration includes non-root execution, a read-only root filesystem, and
   a projected assertion-file credential; compatibility must be tested rather
   than assumed.
2. A permission check blocked the later container-based validation command.
   Pinned Helm chart rendering and Kubernetes/CRD schema checks therefore have
   **not** run. Explicit authorization to execute those validation images is
   needed before resuming.
3. Initial dependency installation found a moderate advisory in `yaml` 2.8.2
   (GHSA-48c2-rrv3-qjmp). The manifest now requests patched `yaml` 2.9.1, but a
   permission check blocked installing the update. The installed package and
   lockfile still reflect 2.8.2. Obtain approval, run `npm install`, and rerun
   all local checks before handoff. Do not use `npm ci` until the lockfile is updated.

No dependency-installation or container-execution permission denial was bypassed.
An approval question could not be answered because the user was unavailable.

## Resume checklist

- [ ] Obtain explicit approval for the local dependency update and validation containers.
- [ ] Update the dependency lockfile and confirm the advisory is resolved.
- [ ] Diagnose and fix local MCP startup; improve captured diagnostics as needed.
- [ ] Run `npm run validate` and `npm run smoke` successfully.
- [ ] Resolve actual chart/schema/runtime findings; update tests and this report.
- [ ] Reconcile the implementation tracker in the plan with observed results.
- [ ] Optionally commit and push only related, verified changes.

## Cloud-only checks intentionally not run

AKS provisioning, OIDC token projection, Entra federation/OBO exchange, delegated
consent, TLS issuance/renewal, connector managed identity, Copilot Studio setup,
per-user calls and denials, wrong-audience/tenant rejection, pod restart recovery,
and complete destroy/redeploy testing all remain user-run acceptance gates.

## Authentication sources

- [Pinned Azure MCP dependencies](https://github.com/microsoft/mcp/blob/Azure.Mcp.Server-4.0.0-beta.11/Directory.Packages.props):
  Microsoft.Identity.Web / Web.Azure 4.6.0 and Identity.Abstractions 11.2.0.
- [Pinned OBO token provider](https://github.com/microsoft/mcp/blob/Azure.Mcp.Server-4.0.0-beta.11/core/Microsoft.Mcp.Core/src/Services/Azure/Authentication/HttpOnBehalfOfTokenCredentialProvider.cs):
  uses the authenticated request user and rejects application-only tokens.
- [Identity.Web 4.6.0 assertion-file loader](https://github.com/AzureAD/microsoft-identity-web/blob/4.6.0/src/Microsoft.Identity.Web.Certificate/SignedAssertionFilePathCredentialsLoader.cs):
  supports `SignedAssertionFilePath` / `SignedAssertionFileDiskPath`.
- [Microsoft workload-identity guidance](https://learn.microsoft.com/entra/msidweb/agent-id-sdk/scenarios/managed-identity):
  explains file-projected AKS assertions versus VM/Container Apps managed-identity credentials.

This establishes a source-supported design, **not** a successful deployed OBO flow.
