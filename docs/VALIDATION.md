# Local validation evidence

Date: 2026-12-01. **Locally validated; ready for user-run deployment.**
No Azure, Entra, Power Platform, or live Kubernetes resources were changed.
This is not evidence of a successful deployed OBO flow.

## Passed

- Azure CLI selected an enabled subscription and acquired an ARM access token.
  Token contents were not displayed or stored in the repository.
- GitHub CLI authenticated successfully and Git could read the repository remote.
- A clean `npm ci --ignore-scripts --registry=https://registry.npmjs.org`
  succeeded with the public-registry lockfile.
- `npm audit --package-lock-only`, using the environment's configured registry,
  reported **zero vulnerabilities**. A separate public npm audit request failed
  its TLS handshake; TLS verification was not disabled.
- `npm run validate` passed, including the Power Platform lifecycle additions;
  `npm run validate:static` was rerun after the empty-list and macro-region fixes:
  - **37 isolated Node tests**, including lifecycle failure propagation,
    ownership/target guards, app reconciliation, partial-state recovery,
    successful mocked deployment, destructive-update confirmation, residual
    resource cleanup guards, VM-size/node-count selection, OAuth metadata, and
    staging-certificate promotion, and fail-fast local CLI prerequisite checks.
    Eighteen Power Platform tests cover tenant/version/ownership guards,
    idempotent provisioning, uncertain-create recovery, failed imports, safe
    property updates, secret rejection, environment-specific federation,
    genuine-export orchestration/cold restore, partial-environment cleanup,
    failed deletion, combined-workflow ordering/retention, native empty lists,
    rejection of unexpected JSON or malformed records before creation,
    exclusive macro-region forwarding, and safe retries of legacy saved state.
  - Script syntax and connector OpenAPI validation.
  - Bicep CLI 0.49.2 compilation and lint without diagnostics.
  - Rendering of pinned Traefik 43.0.0 and cert-manager v1.21.3 charts.
  - Strict Kubernetes/CRD schema checks: **64 resources, 58 valid, zero
    invalid, zero errors, six explicitly skipped vendor CRD definitions**.
    Upstream Kubernetes schemas omit the CustomResourceDefinition kind.
    Authored Certificate and ClusterIssuer resources were validated against
    the pinned external CRD schema catalog; missing schemas are not broadly ignored.
- `npm run smoke` passed against the pinned Azure MCP 4.0.0-beta.11 digest:
  - HTTP startup as UID/GID 1000 with a read-only root and writable `/tmp`.
  - Missing and malformed bearer tokens rejected with HTTP 401.
  - Proxy-facing OAuth metadata correctly reports the HTTPS resource and tenant.
  - Offline MCP initialize/tools/list exposed **five read-only Storage tools**,
    including `storage_account_get` and `storage_blob_container_get`.
    No tools were invoked against Azure.
- Smoke containers used loopback-only ports or disabled networking, mounted no
  Azure credentials, and were removed after the checks.
- Native PAC **2.14.1** successfully ran `copilot init`, `copilot pack` twice
  against the same project/output, and `connector init --connection-template
  OAuthAAD --generate-settings-file` locally, without authentication or an
  environment argument. This produced a genuine agent solution ZIP and official
  OAuth template. It verifies scaffolding/packaging, not import or cloud CRUD.
  Automation uses that template rather than inventing the OAuth schema.
- PAC and its .NET 10 runtime were installed user-locally from official
  Microsoft downloads with verified checksums. The PAC distribution was
  [Power Platform Build Tools v2.0.162](https://github.com/microsoft/powerplatform-build-tools/releases/tag/v2.0.162);
  its published VSIX SHA256 matched
  `104fae04e6103f27de2a8ea19e1c9999a7c42f34660ce14bb912eb815a537806`.
  Public NuGet connectivity failed TLS, so the official GitHub distribution
  was used instead; TLS verification was never disabled.

Versions and immutable image/schema references are in
[config/versions.json](../config/versions.json). Installation and tests do not deploy.

## Findings resolved

- The .NET single-file bundle initially tried to extract native libraries into
  the read-only home directory. Both workload and smoke now set
  `DOTNET_BUNDLE_EXTRACT_BASE_DIR=/tmp/.net` with writable executable temporary
  storage; the root remains read-only. The image's actual account is UID 1000,
  not its base image's unused APP_UID 1654.
- Readiness uses an unauthenticated POST: the MCP root returns 405 for GET,
  whereas a protected POST correctly returns 401.
- OAuth metadata comparisons normalize equivalent root URLs while rejecting
  mismatched origins, paths, or issuers. The smoke preserves the proxy Host
  header as well as HTTPS forwarding.
- Traefik chart values use the v43 `log` and `accessLog` schema.
- Certificate promotion uses distinct staging/production issuers and waits for
  a current-generation Ready condition; an old staging Ready condition cannot pass.
- The vulnerable duplicate YAML parser was removed. Manifest/lockfile agree,
  and resolved dependency URLs no longer require a private package feed.
- Stack response handling follows Azure CLI's flattened outputs. Existing-stack
  updates require exact-name confirmation before the noninteractive deleteAll
  operation; unrelated resources are never adopted.
- A later user-run deployment was rejected because `Standard_D2s_v5` was not
  allowed in the selected subscription/region. Defaults now use two
  `Standard_D4s_v6` nodes, matching the current system-pool minimums and a size
  in that error's allowed list. CLI and Bicep reject fewer than two nodes.
  Local static checks were rerun. The user subsequently reported successful
  infrastructure and identity deployment; this is not proof of working OBO.
- A subsequent workload attempt stopped because native Helm was absent.
  Native Helm 4.0.0 and kubectl v1.36.7 were installed into the existing
  user-local PATH directory after verifying their official download checksums.
  Read-only AKS version metadata selected the matching kubectl minor; local
  version commands passed. The workload now checks both tools before cloud
  access/state changes. No workload deployment was run during this repair.
- The user subsequently reported successful production certificate issuance,
  workload deployment, trusted HTTPS, missing/invalid-token rejection, and
  external OAuth metadata checks. These are user-reported Azure results, not
  assistant-run tests, and do not establish OBO or two-user isolation.
- Copilot Studio reported missing Dataverse in the selected environment.
  The new automated path provisions a separate owned Sandbox with Dataverse
  instead of modifying a shared/default environment. Actual provisioning
  remains tenant-unverified.
- The user successfully ran `platform-login`. A subsequent read-only
  `pac admin list` confirmed no environments were visible; `--json` returned
  exit code 0 with empty stdout/stderr, not `[]`. The parser now handles this
  native empty-list result explicitly. Regression fixtures reflect actual raw
  PAC output and still reject nonempty `null`, objects, and malformed records.
- A user-run create then rejected `unitedstates` as a macro-region. Native
  `pac admin create help` confirms separate `--region` and `--macro-region`
  options. Read-only `environment-management get-supported-locations --json`
  reports `locationSelectionMode: MacroRegion` and supports `north-america`
  (US or Canada). The first correction incorrectly supplied both flags, which
  PAC rejects as mutually exclusive. Creation now passes only `--macro-region`,
  including on confirmed retries using legacy saved state; tests enforce this
  native CLI constraint before simulated provisioning. Provisioning was not rerun
  by the assistant. Inherited command failures now reference terminal output
  rather than printing a misleading `null` diagnostic.

Ephemeral ASP.NET DataProtection-key warnings are expected for the disposable
read-only-home configuration. Persistent keys and multi-replica session behavior
have not been established.

## Cloud-only checks intentionally not run

The assistant has not performed any live provisioning/consent/deletion. Beyond
the user-reported results above, OIDC token projection, Entra federation/OBO,
delegated consent, TLS renewal, per-user calls/denials, wrong-audience/tenant
rejection, pod restart recovery, and complete destroy/redeploy remain user-run
acceptance gates.

Beyond the successful user login and read-only empty-list check, nonempty
authenticated JSON list shapes, Dataverse creation/deletion, solution import/export, and initial
secretless connector creation/update are mocked, not tenant-certified. The
installed CLI's command options, OAuth template, and download filenames were
checked offline; a real tenant must still accept them. Managed-identity
enablement and agent-tool attachment remain explicit first-time portal steps.
User connections/sign-in are not exported authenticated sessions. Cold restores
must obtain federation for the new environment rather than reuse the old one.

Follow the [operator runbook](RUNBOOK.md) in order. If connector-managed identity
is unavailable, stop for a credential decision; no secret fallback is included.
Use exact cross-account container reads to prove denial, not filtered discovery.
Track real cloud results in [PLAN.md](../PLAN.md).

## Authentication sources

- [Pinned Azure MCP dependencies](https://github.com/microsoft/mcp/blob/Azure.Mcp.Server-4.0.0-beta.11/Directory.Packages.props):
  Microsoft.Identity.Web / Web.Azure 4.6.0 and Identity.Abstractions 11.2.0.
- [Pinned OBO token provider](https://github.com/microsoft/mcp/blob/Azure.Mcp.Server-4.0.0-beta.11/core/Microsoft.Mcp.Core/src/Services/Azure/Authentication/HttpOnBehalfOfTokenCredentialProvider.cs):
  uses the authenticated request user and rejects application-only tokens.
- [Identity.Web 4.6.0 assertion-file loader](https://github.com/AzureAD/microsoft-identity-web/blob/4.6.0/src/Microsoft.Identity.Web.Certificate/SignedAssertionFilePathCredentialsLoader.cs):
  supports SignedAssertionFilePath / SignedAssertionFileDiskPath.
- [Microsoft workload-identity guidance](https://learn.microsoft.com/entra/msidweb/agent-id-sdk/scenarios/managed-identity):
  explains file-projected AKS assertions versus VM/Container Apps credentials.
- [PAC installation](https://learn.microsoft.com/en-us/power-platform/developer/howto/install-cli-net-tool),
  [admin](https://learn.microsoft.com/en-us/power-platform/developer/cli/reference/admin),
  [auth](https://learn.microsoft.com/en-us/power-platform/developer/cli/reference/auth),
  [Copilot](https://learn.microsoft.com/en-us/power-platform/developer/cli/reference/copilot),
  [connector](https://learn.microsoft.com/en-us/power-platform/developer/cli/reference/connector), and
  [solution](https://learn.microsoft.com/en-us/power-platform/developer/cli/reference/solution):
  supported CLI surface; managed-identity connector enablement/tool binding are
  not assumed to be automatable through undocumented API properties.
