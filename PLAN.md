# Copilot Studio + Azure MCP on AKS: OBO demo plan

## Goal and scope

Create a repeatable demo in which a Copilot Studio agent calls the official
Azure MCP Server running in an AKS pod. Azure operations must execute on behalf
of the signed-in user, respecting that user's Azure permissions.

Copilot Studio is Microsoft-hosted SaaS: we configure an environment, agent,
connector, and user connections there; we do not install Copilot Studio on AKS.

Autopilot is authorized to implement this plan and perform local validation
only. The user will perform deployment. Update checkboxes and record decisions
as work proceeds; never mark cloud acceptance tests complete based on local checks.

The demo is an on-demand sandbox, not an event with a fixed date: deploy it,
test it, remove it when finished, and recreate it later from the same repository.

## Cross-tenant feasibility gate (2026-12-09)

The user now has an existing Dataverse environment in a different Entra tenant
but cannot obtain an Azure subscription there. Keep AKS and all billable Azure
resources in the original subscription. The existing Power Platform environment
must be treated as externally managed: no adoption as a script-owned Sandbox,
no implicit environment creation, and no whole-environment teardown.

The user explicitly selected **retain seamless connector SSO and investigate
feasibility first**, with **local implementation/validation only**. Do not silently
substitute interactive connector login, shared maker credentials, app-only data
access, or a relaxed token issuer. No cross-tenant implementation is complete.
The existing commands below remain the previously tested single-tenant path,
not a validated deployment recipe for this new arrangement.

### Verified constraints

- [Copilot Studio multitenant mode](https://learn.microsoft.com/en-us/microsoft-copilot-studio/multi-tenant-overview)
  explicitly excludes MCP tools, custom connectors, and delegated end-user
  authentication in the current preview. Enabling it is not the solution.
  Agent-channel SSO and connector/downstream authentication are separate layers.
- [OBO with guest users](https://learn.microsoft.com/en-us/entra/msal/dotnet/acquiring-tokens/web-apps-apis/on-behalf-of-flow#important-note-on-on-behalf-of-obo-flow-with-guest-users)
  must use the tenant represented by the incoming token's `tid`. A guest
  invitation, `common` authority, multitenant app setting, or federated workload
  credential alone does not turn a token from one tenant into the other tenant's
  guest-user token. Resource-tenant login is a different authentication step.
- [Custom connector SSO](https://learn.microsoft.com/en-us/microsoft-copilot-studio/advanced-custom-connector-on-behalf-of)
  requires connector-app API scope/preauthorization for Azure API Connections
  in addition to the server's OBO configuration. The existing connector-client
  app setup does not implement that complete SSO contract. Do not claim that
  `Enable on-behalf-of login = true` alone proves seamless SSO.
- [Power Platform tenant isolation](https://learn.microsoft.com/en-us/power-platform/admin/cross-tenant-restrictions)
  and DLP may block even properly authenticated cross-tenant connections.
  Any exception must be narrowly approved, not a global policy disablement.

### Candidate designs requiring a scope decision

1. **Management-plane-only demo using Azure Lighthouse.**
   Keep users, agent, connector client app, and MCP server app in the Power
   Platform tenant; host the pod in the original subscription. An Azure
   subscription is not needed merely to register Entra apps in the Power
   Platform tenant, but app-registration/federation/consent permissions are
   still required there. Federate the AKS service-account assertion to that
   server app. Delegate only dedicated demo resource groups in the original
   subscription to selected Power Platform-tenant users/security groups using
   Lighthouse Reader authorizations. The workload application gets no demo-data
   role. This keeps the user-token/OBO authority in one tenant while ARM honors
   explicit cross-tenant delegated access.

   [Lighthouse architecture](https://learn.microsoft.com/en-us/azure/lighthouse/concepts/architecture)
   supports this ARM access model without a subscription in the managing tenant.
   However, [roles containing DataActions are unsupported](https://learn.microsoft.com/en-us/azure/lighthouse/concepts/tenants-users-roles#role-support-for-azure-lighthouse).
   The pinned MCP
   [Storage service](https://github.com/microsoft/mcp/blob/Azure.Mcp.Server-4.0.0-beta.11/tools/Azure.Mcp.Tools.Storage/src/Services/StorageService.cs)
   uses `BlobServiceClient` and `BlobContainerClient.GetPropertiesAsync` for
   container reads: these are data-plane calls, not ARM metadata reads.
   Therefore Lighthouse is not a drop-in replacement for the existing Storage
   Blob Data Reader/container-denial scenario. It requires explicitly limiting
   tools/fixtures/tests to management-plane behavior and proving the complete
   Copilot Studio SSO -> MCP OBO -> delegated ARM chain in the tenant. No complete
   end-to-end integration has been validated.

2. **Preserve full Storage behavior with explicit Azure-tenant user connections.**
   Keep both application registrations and server OBO authority in the original
   tenant and sign each connector user into that tenant (using a redeemed guest
   identity if needed). This is a separate connection-sign-in model, not an
   established seamless cross-tenant SSO solution. The user has not selected it.
   Managed-identity federation and tenant policy still need validation.

No evidence establishes the complete current blob-data demo with seamless
cross-tenant connector SSO. Do not rebuild paid AKS resources solely to test an
unresolved identity assumption.

### Next work, after the design decision

- [x] Research documented SSO, multitenant-mode, OBO, and Lighthouse boundaries.
- [ ] Agree whether a Lighthouse management-plane-only demo is acceptable, or
  whether explicit per-user resource-tenant sign-in can replace seamless SSO.
- [ ] Confirm Entra app-registration/consent permissions in the chosen identity
  tenant and selected demo users' object IDs there; do not infer them from email.
- [ ] Separate Azure subscription/tenant, authentication tenant, and Power
  Platform tenant/profile in state and commands; reject implicit target changes.
- [ ] Validate access to the exact existing Dataverse environment using maker
  permissions, with no tenant-admin enumeration requirement.
- [ ] Add external-environment binding and safe artifact lifecycle; whole
  environment deletion must be impossible for externally managed environments.
- [ ] Implement the chosen identity/authorization design, focused regression
  tests, and an updated deploy/consent/test/cleanup runbook.
- [ ] User-run: verify SSO, token issuer/audience, successful and denied calls,
  user isolation, and destroy/redeploy before declaring the demo ready.

## Previous single-tenant implementation status (2026-12-01)

Implementation is **locally validated and ready for user-run deployment**.
Azure/GitHub authentication, 37 focused tests, Bicep compilation/lint, OpenAPI,
pinned Helm rendering, and Kubernetes/CRD schemas passed (58 valid resources;
six upstream vendor CRD definitions explicitly skipped). The pinned MCP image
starts non-root/read-only, rejects missing/invalid tokens, reports HTTPS proxy
metadata, and exposes five read-only Storage tools offline. These checks do
not prove live federation/OBO or tenant-policy compatibility.
The first user-run deployment was rejected for an unavailable VM size. The
default is now two `Standard_D4s_v6` system nodes (four vCPUs each), and the user
reported a successful infrastructure/identity retry. After native Helm/kubectl
were installed, the user also reported successful workload deployment, production
TLS, missing/invalid-token rejection, and external OAuth metadata verification.
These reports do not establish delegated OBO or two-user authorization.

Power Platform lifecycle automation is implemented and locally tested: a
dedicated Sandbox/Dataverse, CLI-generated agent, solution-aware OAuth/OBO
connector, configuration/federation refresh, real solution capture/restore, and
ownership-checked cleanup. PAC 2.14.1 successfully generated and repeatedly
packaged a real agent offline and generated its OAuth connector template.
Authenticated Power Platform provisioning/import/update/delete has not been run.
The user successfully authenticated PAC; a read-only check confirmed its empty
environment list emits no JSON. Parsing now accepts that native empty result,
with regression coverage, while rejecting unexpected nonempty JSON.
The next user-run creation was rejected for an invalid macro-region. Read-only
location discovery confirmed `MacroRegion` mode; creation now supplies
only `--macro-region north-america`, not the mutually exclusive `--region`.
The legacy `unitedstates` value remains in state for compatibility. Confirmed retries
augment saved state without replacing ownership or bypassing uncertain-create
guards. North America allows US or Canada placement.

**Provisioning blocker:** Power Platform rejected the Sandbox create because
the caller lacks an environment-creation license entitlement. A tenant admin must
verify an eligible assigned license/service plan or an applicable service-admin
exemption, available Dataverse capacity, and environment-creation policy.
Azure subscription permissions do not satisfy these requirements. No automatic
license purchase, role assignment, or switch to an expiring trial is implemented.
First-time connector managed-identity setup, agent-tool attachment, tenant
permissions, and per-user sign-in remain explicit gates.

**Teardown status:** the user ran Azure cleanup. Subsequent read-only checks
confirmed the deployment stack and matching demo resource groups, including the
recorded AKS node group, are absent. PAC reports no visible environments.
Cleanup remains incomplete: both demo Entra app registrations and their service
principals still exist, have no Entra owners, and deletion was denied. The
script's ownership tags are tracking markers, not directory permissions.
An authorized Entra application administrator must finish identity cleanup;
retain local state until this is verified. The assistant performed no deletions.

See [validation evidence](docs/VALIDATION.md) and the
[operator runbook](docs/RUNBOOK.md). No Azure, Entra, Power Platform, or live
Kubernetes deployment/consent/cleanup actions were executed by the assistant.

- [x] Verify usable Azure CLI and GitHub authentication without exposing tokens.
- [x] Implement subscription-stack Bicep, synthetic Storage fixtures, and optional existing-user RBAC.
- [x] Implement direct assertion-file federation, ownership tracking, and deploy/verify/destroy entry points.
- [x] Add Kubernetes, ingress/TLS, connector artifacts, and operator instructions.
- [x] Pass isolated lifecycle/safety tests, Bicep compilation/lint, and OpenAPI validation.
- [x] Remove the duplicate vulnerable parser and reconcile the manifest/lockfile.
- [x] Use portable public npm URLs, verify clean installation, and audit dependencies.
- [x] Diagnose/fix local MCP container startup and pass smoke checks.
- [x] Pass pinned Helm rendering and Kubernetes/CRD schema checks.
- [x] Automate Power Platform bootstrap, synchronization, solution backup/restore,
  and confirmed cleanup; coordinate Azure and Power Platform with `up`/`down`.
- [x] Validate Power Platform lifecycle/ownership/failure handling with mocks and
  verify native PAC agent packaging and OAuth templating offline.
- [x] Complete the local handoff; committing/pushing verified changes is optional.

## Autopilot handoff: authority and completion criteria

- Implement infrastructure, configuration, scripts, focused tests, and operator
  documentation. Committing to the working branch and pushing that branch is
  allowed; do not include unrelated working-tree changes.
- Do not deploy, update, or delete Azure, Entra, Kubernetes, or Power Platform
  resources. Do not assign roles, grant consent, create credentials, request
  certificates, or run live end-to-end tests during this implementation.
- The user will sign in with Azure CLI before starting Autopilot. Read the
  selected subscription and tenant using `az account show` when needed; support
  explicit overrides and display the resolved target in deployment commands.
  An authenticated CLI is not authorization to deploy.
- Validate locally using Bicep build/lint, manifest/schema checks, script syntax
  checks, and focused tests with mocked cloud commands where appropriate.
  Do not invoke live deployment validation or a live Kubernetes cluster.
- Keep cloud-only gates below as operator-run deployment checkpoints. Implement
  the later phases using a documented, source-supported authentication design;
  unresolved runtime feasibility must be explicit, not disguised as validation.
- Prefer secretless credentials for both the MCP server and connector.
  If a supported secretless path cannot be established, document the exact
  limitation and stop that credential decision for discussion. Do not silently
  introduce a client secret or certificate credential.
- Preview/beta Azure MCP releases are acceptable. Pin the selected image and
  document the release's limitations; do not use a floating `latest` tag.
- No budget approval or scheduled demo date is required for implementation.
  Keep the sandbox minimal and removable without adding budget-management scope.
- Deliver a local-validation report plus precise user-run deployment, consent,
  Copilot Studio setup, verification, and cleanup steps. Clearly label unrun
  cloud tests and any remaining manual steps; do not fabricate solution exports.

The Power Platform environment is the container in Microsoft's SaaS platform
that holds the Copilot Studio agent, custom connector, and user connections.
It is not another AKS workload. The automated path creates its own dedicated
Sandbox with Dataverse; it never adopts a default/shared environment. An existing
environment is only an explicitly manual alternative.

## Decisions and open questions

| Item | Decision / status |
| --- | --- |
| Demo | Read-only Azure Storage discovery; existing tenant users, with two selected for permission-isolation testing |
| Infrastructure as code | Bicep deployed through Azure deployment stacks; Kubernetes manifests for the workload |
| Hosting | New AKS deployment; Azure MCP container in a pod |
| Endpoint | Public HTTPS, protected by Microsoft Entra OAuth |
| Initial channel | Copilot Studio test chat; publishing to another channel is separate scope |
| Access prerequisites | User reports Azure, Entra, and Copilot Studio prerequisites are available; verify effective permissions in phase 0 |
| Tenant model | Proposed: one tenant for users, apps, Azure, and Power Platform |
| Subscription / region | Resolve subscription/tenant from the user's signed-in Azure CLI, with explicit overrides; default region `eastus2` |
| Power Platform environment | Script-owned Sandbox with Dataverse; only macro-region `north-america` (US or Canada) sent to PAC; legacy region retained in state only; verify licensing, capacity, admin permissions, and DLP policy |
| DNS / TLS | No custom domain or DNS zone; Azure-provided public hostname with automated trusted TLS; validate issuance early |
| Cost / lifetime | Deploy/test/delete on demand; no fixed demo/deletion date or budget prerequisite; use a minimal cluster |
| Teardown | `down` coordinates owned Sandbox deletion and Azure/Entra cleanup; `down --keep-platform` explicitly retains configured SaaS state for repeat demos |
| Connector credentials | OAuth/OBO properties automated; one-time managed-identity switch/generated federation details remain portal gates; saved federation reapplied only to the same environment |
| MCP release | `4.0.0-beta.11` pinned by digest in `config/versions.json`; local startup/tool discovery passed; cloud OBO remains unverified |
| Certificate contact | User-supplied contact email is available; accept it as a runtime parameter rather than hardcoding personal contact details |
| Demo accounts | Use existing tenant accounts; do not create special demo users or modify their existing roles |
| Owners / demo date | Owner TBD; no scheduled demo date |

## On-demand deployment and teardown

Use **Azure deployment stacks** (not Azure Deployment Environments or DevTest
Labs) to manage the Bicep-defined Azure resources as a disposable unit.

- Use a subscription-scoped stack so the template can own the dedicated
  infrastructure and demo-data resource groups, not just resources within them.
- Set `--action-on-unmanage deleteAll` and `--deny-settings-mode none`.
  Deleting the stack should delete its managed resources and resource groups;
  removing resources from the template can also delete them during an update.
  Preview/review the affected resources before either operation.
- Never include shared resource groups or unrelated resources in the stack.
  Do not retain paid infrastructure by default after teardown.
- Provide repeatable deploy, verify, and destroy entry points. Destroy must
  identify the exact subscription/stack and request confirmation before deletion.
- Keep Entra app setup outside the stack: the Bicep Microsoft Graph provider
  does not support deployment stacks. Track created object IDs for repeatable
  setup and explicit cleanup, including recovery from a partial deployment.
- Track Power Platform objects separately too. Aim for one documented teardown
  workflow that coordinates these cleanup steps, without claiming that stack
  deletion removes Entra apps, connectors, user connections, or agents.
- Implement this coordination with `up`/`down`. Full `down` exports a linked
  solution before deleting the owned Sandbox, verifies deletion, then removes
  Azure/Entra. Export/delete errors stop the workflow. Retained-platform mode
  must be requested explicitly and continues consuming Dataverse capacity.
- Preserve the configured environment with `down --keep-platform` for the
  shortest repeat-demo cycle. Full deletion/cold restore can require new
  connector federation, user connections, and sign-in; a solution ZIP is not a
  portable authenticated session. Keep genuine exports private, not in Git.
- AKS creates resources indirectly in its node resource group. They are not
  individually stack-managed; let AKS delete them through its normal lifecycle
  and verify no orphaned resource group, disks, load balancers, or public IPs remain.
- Full recreation may change app IDs, AKS OIDC issuer, hostname, certificate,
  and connector settings. Refresh federation and connector configuration from
  deployment outputs; document any remaining sign-in/consent steps.

### HTTPS without custom DNS

Use an Azure public-IP DNS label and its Azure-provided FQDN, such as
`<label>.eastus2.cloudapp.azure.com` (the exact format can vary with Azure DNS
label-scope settings). No domain purchase, custom DNS records, or Azure DNS
zone is required.

Provision a Standard static public IP in a stack-owned resource group and
give the AKS infrastructure identity the narrowly scoped access needed to
attach it to the selected ingress. Automate a trusted certificate using
cert-manager / Let's Encrypt HTTP-01 with a compatible, supported ingress.
Validate this combination early; an Azure hostname does not itself include
a TLS certificate.

Only the ACME challenge path needs unauthenticated HTTP on port 80. MCP stays
OAuth-protected over HTTPS on port 443. Test issuance with the CA's staging
endpoint first, then obtain a production-trusted certificate before connecting
Copilot Studio. Automate renewal and account for CA rate limits when repeatedly
destroying/recreating the sandbox; do not work around them with untrusted TLS.
Hostname reuse after full deletion is not guaranteed.

## Target architecture

```text
User A or User B
  -> Copilot Studio agent (Microsoft SaaS)
  -> Power Platform custom connector, using that user's connection
  -> Public HTTPS ingress
  -> Kubernetes Service -> Azure MCP Deployment / pod
  -> Entra OBO token exchange
  -> Azure Resource Manager / Azure Storage, as the user
```

Entra participates in both connector sign-in and the server's OBO exchange.
The ingress forwards the authorization header; the MCP server validates the
incoming token and uses it as the user assertion for the downstream exchange.

### Identity model: keep these roles separate

1. **Connector client app registration**: authenticates the Power Platform
   connector and requests delegated access to the MCP server.
2. **MCP server app registration**: represents the protected MCP API, exposes
   `Mcp.Tools.ReadWrite`, validates incoming tokens, and requests delegated
   downstream permissions. The scope name does not override read-only tool
   filtering or Azure RBAC.
3. **Server workload credential**: proves the server application's identity
   during OBO. Prefer AKS workload identity and federation, subject to the
   compatibility gate below. It must not replace the user as the identity used
   for demo resource access.
4. **Demo users**: existing tenant users retain their existing permissions.
   Optional explicit role assignments apply only to new demo scopes and are
   performed by the user during deployment. OAuth consent permits delegation;
   it does not grant Azure resource access.
5. **AKS infrastructure identities**: cluster, kubelet, and ingress identities
   have infrastructure duties only, separate from the MCP server credential.

The official OBO sample uses a user-assigned managed identity as a federated
credential for the server app. This implementation instead uses direct AKS
service-account federation on the server app and Identity.Web's
`SignedAssertionFilePath` credential. This avoids dependence on a VM-style
managed-identity endpoint. Enabling AKS workload identity alone is not OBO;
the complete deployed exchange remains a user-run proof.

## Key feasibility gate

Microsoft documents Azure MCP OBO with Container Apps, not an end-to-end AKS
recipe in the sources below. Treat AKS as an adaptation to validate, not a
drop-in template replacement.

Before completing the full agent experience:

- Pin an image that supports HTTP transport and `UseOnBehalfOf`.
- Verify how its authentication library obtains the server credential in AKS.
  The sample's `SignedAssertionFromManagedIdentity` configuration must not be
  assumed to consume a projected Kubernetes service-account token.
- Prove either the supported AKS -> managed identity -> server-app federation
  chain or a supported direct workload-federation credential for the server app.
- If neither works with the selected image, document the blocker and discuss a
  server-version change or credential fallback before implementing that fallback.
  Do not silently substitute app-only authentication or change hosting to Container Apps.
- Verify one delegated Azure tool call succeeds and another is denied according
  to the user's RBAC, before investing in the full demo polish.

These runtime checks are performed by the user after implementation, not by
Autopilot. Before the first OBO test, deploy the minimal synthetic Storage
fixtures and select existing users with known effective permissions as described
in phase 3. Do not defer those prerequisites until after the OBO gate.

## Work tracker

`[ ]` pending; `[x]` complete. Record blockers beneath the affected item.
Cloud actions describe the eventual user-run workflow: Autopilot implements
their tooling/instructions and leaves execution unchecked. Local completion
does not depend on performing those cloud actions. Checked artifact/design tasks
mean local implementation only; the user-run exit and cloud acceptance gates
remain pending unless an explicit user-reported result is recorded. Local checks
never satisfy a cloud gate.

### Phase 0 - Confirm prerequisites and boundaries

- [x] Resolve subscription/tenant from Azure CLI and define resource naming;
  provide a user-run preflight for East US 2 quota/availability. Keep region
  parameterized for an explicitly agreed fallback; budget is not a prerequisite.
- [ ] Confirm subscription-scope deployment-stack permissions and permissions
  to create/delete the dedicated resource groups; agree the on-demand teardown workflow.
- [ ] Confirm Azure resource-creation permissions and permission to assign demo RBAC roles.
- [ ] Confirm Entra app-registration permissions and an administrator available
  to review/grant the required delegated consent. Subscription Owner alone does
  not grant Entra administration rights.
- [ ] Confirm Copilot Studio/Power Apps licensing, capacity, environment access,
  custom-connector permissions, DLP policy, and availability of MCP tooling.
  Blocked: user-run Sandbox creation reports that the caller has no license
  allowing environment creation. Resolve the entitlement/admin-exemption check
  before retrying; retain at least 1 GB of available Dataverse database capacity.
- [x] Document selecting existing tenant users and verifying their environment,
  test-chat access, and effective Azure RBAC. Do not create dedicated accounts
  or use shared maker credentials.
- [x] Validate an Azure-provided public-IP hostname with automated HTTP-01 TLS
  issuance and a currently supported AKS ingress. No custom domain or DNS zone.
  User reported successful production TLS and HTTPS verification.
- [x] Confirm local tooling: Azure CLI/Bicep, kubectl, and the selected manifest
  deployment tooling. Native PAC 2.14.1 and .NET 10 are installed for the
  Power Platform lifecycle; PAC packaging/template checks passed offline.

**Implementation exit:** parameter handling, prerequisite checks, and operator
instructions exist and pass applicable local checks.
**User-run exit:** cloud prerequisites verified and deployment target confirmed.

### Phase 1 - Define and validate the authentication contract

Depends on phase 0.

- [x] Inspect the selected Azure MCP release and official OBO sample; record
  image digest, startup flags, configuration keys, port, MCP path, and session behavior.
- [x] Limit tools to the `storage` namespace and enable `--read-only`.
  The reference startup uses `--transport http --outgoing-auth-strategy
  UseOnBehalfOf --mode all --read-only --namespace storage`; verify against the pinned release.
- [x] Identify the exact discovery/read tools for the demo and their downstream
  APIs. Separate ARM management-plane access from Storage data-plane access.
- [x] Define server app scope, accepted audience/issuer/tenant, client delegated
  permission, preauthorization, and downstream delegated permissions.
- [ ] Review the sample's ARM and Storage delegated permissions; include only
  what the selected tools require, and obtain the necessary admin consent.
- [ ] Select and validate the AKS server-credential chain described above.
  Record each federation issuer, subject, and audience; distinguish Kubernetes
  service-account federation from managed-identity-to-server-app federation.
- [ ] Include the minimal phase 3 Storage fixtures and existing-user access
  preflight in the initial deployment used for OBO validation.
- [ ] Verify token/audience and credential compatibility using a minimal
  deployed pod and a supported MCP client before completing later phases.
  Reuse this deployment in phase 2 rather than building a throwaway second stack.

**User-run exit:** successful user-delegated Azure call from an AKS-hosted MCP server,
with a documented credential chain. Block subsequent integration if this fails.

### Phase 2 - Make the Azure and AKS deployment reproducible

Infrastructure work needed for phase 1 can proceed after phase 0. Local
implementation uses the phase 1 source-supported design; cloud verification
of the final workload configuration remains a user-run gate.

- [x] Create parameterized Bicep for the demo resource group, AKS, networking,
  required identities, public endpoint resources, and monitoring.
- [x] Deploy through a subscription-scoped deployment stack that owns all
  dedicated demo resource groups, using `deleteAll` and no deny settings.
  Include repeatable deployment/update and confirmed teardown commands.
  User reported successful infrastructure/identity deployment; teardown remains untested.
- [ ] Enable AKS OIDC issuer and workload identity; configure namespace,
  service account, federation, annotations, and pod labels as required by the
  validated credential chain.
- [x] Automate Entra application/service-principal setup separately from the
  stack using repeatable CLI steps or a separate supported Graph deployment.
  Record owned object IDs; document consent and callback-URI steps that remain manual.
- [x] Add Kubernetes Deployment, ClusterIP Service, ingress/gateway routing,
  and non-secret configuration. Start with one replica; verify MCP session
  requirements before adding replicas.
- [x] Pull the official image from
  `mcr.microsoft.com/azure-sdk/azure-mcp`, pinned by digest. No custom build or
  ACR is required unless policy or a proven technical constraint demands it.
- [x] Configure CPU/memory requests and limits, supported health probes,
  non-root execution where supported, and no unnecessary privileged access.
- [ ] Configure the stack-owned static public IP, Azure DNS label, automated
  trusted TLS issuance/renewal, appropriate streaming/timeouts, and forwarding
  of required MCP headers and HTTP methods. Expose HTTP only as needed for ACME.
- [x] Validate external HTTPS URLs in OAuth metadata. Review proxy trust and
  forwarded-header settings explicitly; do not copy the Container Apps
  `DANGEROUSLY_*` settings without assessing the AKS network boundary.
  Local proxy checks passed; the user reported successful external verification.
- [ ] Block direct public access to the pod/service. Restrict internal backend
  traffic and decide whether ingress-to-pod TLS is required; that traffic is
  not necessarily confined to one pod on AKS.
- [ ] Provide necessary outbound access to Entra, image registry, ARM, selected
  Storage endpoints, and monitoring; avoid undocumented broad firewall changes.
- [ ] Enable useful pod/ingress logs and Entra sign-in diagnostics without
  recording access tokens, authorization headers, secrets, or sensitive tool output.
- [ ] Capture non-secret deployment outputs and verify rerunning deployment is safe.
- [x] Provide deploy/verify/destroy entry points, defaulting to `eastus2`;
  record partial-deployment state so cleanup does not depend on complete success.

**Exit:** reproducible AKS deployment, healthy pod, trusted HTTPS endpoint, and
working OBO with no app-only fallback or demo-data RBAC granted to the MCP identity.

### Phase 3 - Prepare controlled demo resources and select existing users

Depends on phase 0 and the tool/API choices from phase 1, not on completion of
its runtime gate. Include the minimum fixtures/access checks in the initial OBO
deployment; this phase does not create tenant users.

- [ ] Create synthetic Storage resources in isolated demo resource groups.
- [x] Define an access matrix for selected existing tenant users, preferably
  with distinct permitted demo scopes. Accept user object IDs as parameters;
  no special accounts are required and tenant membership alone grants no Azure access.
- [ ] Assign management-plane Reader only at the required scopes. Add Storage
  data-plane reader roles only if the selected tools actually read blob data.
- [ ] Check inherited roles and group memberships: a subscription-wide Reader
  or Owner assignment would invalidate the intended denied-access demonstration.
- [ ] If selected users already have broad access, report that the denial
  scenario cannot be proven with them. Have the user select another existing
  account; do not remove existing roles or manufacture a passing result.
- [ ] Verify each user's allowed and denied operations directly against the
  same Azure API before testing through MCP; wait for RBAC propagation.
- [x] Select one exact cross-scope read that reliably returns an authorization
  denial. Discovery/list APIs can filter results or return an empty list, which
  alone is insufficient proof of a denied operation.

**Exit:** documented expected results for both users and no production data.

### Phase 4 - Configure Copilot Studio and the MCP connector

Depends on phases 1-3.

Use the custom-connector path initially because the Azure MCP OBO walkthrough
documents its explicit OBO settings. The newer MCP onboarding wizard is an
alternative only after validating equivalent authentication and per-user behavior.

**Locally implemented automation (not cloud acceptance):**

- [x] Add `platform-login` and verify CLI version, tenant, ownership, and geography.
- [x] Create a dedicated Sandbox/Dataverse with persisted ownership markers and
  recovery guards for uncertain create responses; reject shared/default environments.
- [x] Generate/package/import a draft agent with the official PAC CLI and create
  a solution-aware OAuth/OBO connector from its official OAuthAAD template.
- [x] Refresh actual connector properties without discarding server-generated
  managed-identity metadata; reject client secrets and save environment-specific federation.
- [x] Export genuine solutions, restore captured agent/connector customizations,
  and delete only the owned Sandbox after successful backup where linked.
- [x] Add combined `up`/`down`, explicit `--keep-platform`, and fail-fast ordering;
  document the first-time gates and cold-restore limits.

**User-run cloud gates:**

- [ ] Run `platform-login`/`platform-up`; verify Dataverse, agent import, and
  connector creation in the dedicated environment under the tenant's policies.
- [x] Define the actual MCP route in connector OpenAPI with
  `x-ms-agentic-protocol: mcp-streamable-1.0`. Use Streamable HTTP, not legacy SSE.
- [ ] Configure OAuth 2.0 / Azure Active Directory using the connector client
  app ID and the selected tenant.
- [ ] Set **Enable on-behalf-of login** to `true`, **Resource URL** to the
  server app client ID, and **Scope** to `<server-app-client-id>/.default`,
  as documented in the Azure MCP OBO guide. Verify these values against the
  deployed app's identifier URI and accepted token audience.
- [ ] Configure connector-managed identity and its client-app federated
  credential if available. If unavailable, explain the limitation and request
  a credential decision before adding a secret-based fallback. A connector
  client secret authenticates the connector app, not the user, and is separate
  from the MCP server's credential for its downstream OBO exchange.
- [ ] Copy the generated connector redirect URI into the client app's Web
  redirect URIs exactly; complete consent and establish the user connection.
- [ ] Add the connector/MCP tool to the agent and verify tool discovery.
- [ ] Configure end-user credentials, not maker-provided shared credentials;
  verify the agent/channel authentication settings support that behavior.
  Agent sign-in and connector authorization are separate configuration layers.
- [ ] Create separate connections and isolated browser/test sessions for
  User A and User B. Confirm each connection belongs to the intended user.
- [ ] Add concise agent instructions for the chosen read-only scenario:
  use explicit demo scopes and report authorization failures without inventing results.

**Exit:** both users can invoke the MCP tools from test chat through their own
connections. No Teams or other channel rollout is implied by test-chat success.

### Phase 5 - Verify and rehearse

Depends on phase 4.

- [ ] Record image/configuration versions and a concise, redacted results table
  for the acceptance tests below.
- [ ] Trace at least one successful and one denied request through connector,
  pod, Entra OBO exchange, and downstream API, using available correlation IDs.
- [ ] Confirm downstream identity is the intended user, not the maker, pod,
  cluster, or connector application; use redacted identity/sign-in evidence
  and Azure diagnostic logs where supported.
- [ ] Rehearse switching users, renewed sign-in/connection use, pod restart,
  and recovery from consent/RBAC propagation issues.
- [ ] Exercise the full deploy -> test -> destroy -> redeploy -> test cycle,
  refreshing federation, certificates, connector endpoints, and user connections
  as needed. Verify teardown leaves no demo-owned billable Azure resources.
- [x] Write the demo runbook: prerequisites, exact prompts/tool calls, expected
  outputs, recovery steps, and teardown. Keep live tokens/secrets out of evidence.

## Acceptance tests

The following are user-run cloud acceptance tests, not Autopilot's local
completion criteria. Local checks can validate artifacts, but cannot prove OBO,
trusted certificate issuance, tenant policy compatibility, or full teardown.

| Test | Required result |
| --- | --- |
| AKS hosting | Pinned official image is running in a healthy AKS pod |
| HTTPS/MCP | Valid trusted TLS; initialize, tools/list, and tools/call work through the public endpoint |
| Missing/invalid token | MCP access rejected; no Azure tool executes |
| Wrong tenant/audience | Token rejected by server authentication |
| Tool restrictions | Only intended read-only Storage tools exposed; no write tools |
| User A allowed | Intended discovery/read succeeds in A's scope |
| User B allowed | Intended discovery/read succeeds in B's scope |
| Cross-scope denied | Exact read against the other user's resource fails with authorization denial, not fabricated or cached data |
| Identity isolation | Independent connections preserve user identity; neither inherits maker or managed-identity permissions |
| Failure visibility | Consent, authentication, and authorization errors are distinguishable; no success-shaped fallback |
| Repeatability | Documented deployment and restart preserve the tested behavior |
| On-demand lifecycle | Stack-backed deploy, complete teardown, and fresh redeploy pass the same two-user OBO tests |
| No custom DNS | Copilot Studio connects over trusted HTTPS using only the Azure-provided public hostname |

A conversational answer alone does not pass: confirm the actual tool call,
downstream result, and relevant identity evidence.

## Implementation deliverables

Implemented locally; validate their deployed behavior using the cloud gates above:

- Stack-backed Bicep infrastructure and non-secret parameter examples, defaulting
  to East US 2.
- Deploy/verify/destroy entry points with explicit ownership tracking and
  partial-deployment recovery.
- Kubernetes workload/service/ingress configuration.
- Repeatable Entra setup steps and a consent checklist.
- Connector OpenAPI plus redacted configuration/export instructions.
- Agent configuration or solution export where supported.
- Power Platform lifecycle commands, genuine solution backup/restore, and
  coordinated Azure/SaaS teardown with explicit retention.
- Demo runbook, acceptance-test results, and cleanup instructions.

## Cleanup checklist

- [ ] Run confirmed `down` to export the linked solution and delete the owned
  Sandbox, including agent, connections, connector, and solution artifacts.
  If using `--keep-platform`, record the intentional retained capacity instead;
  this is not full cleanup. Never delete unrelated/shared environments.
- [ ] Revoke/delete connector credentials, federated credentials, delegated
  grants, app registrations, and service principals created for this demo.
- [ ] Remove demo RBAC assignments and synthetic Storage resources.
- [ ] Delete the subscription-scoped deployment stack using
  `az stack sub delete --name <demo-stack-name> --subscription <subscription-id>
  --action-on-unmanage deleteAll`, after reviewing its managed resources and
  confirming the exact target. Preserve shared resources.
- [ ] Verify AKS teardown removed its node resource group and indirectly
  created resources. Explicitly check for residual public IPs, disks, monitoring,
  identities, and partially created resources outside stack ownership.
- [ ] Confirm the public-IP DNS label and cluster-held certificates were removed;
  there are no custom DNS records or zones to clean up. Check ongoing Azure or
  Power Platform charges.

Deleting an Azure resource group does not remove Entra or Power Platform objects.

## Risks to resolve early

| Risk | Mitigation / stop condition |
| --- | --- |
| Selected server credential configuration is incompatible with AKS | Phase 1 is a go/no-go gate; explicitly agree any credential/version change |
| OBO-capable image is preview/beta | Preview use is accepted; pin and record the exact release and limitations |
| Tenant policy blocks consent, connectors, or user connections | Validate in phase 0 with the appropriate administrators |
| Managed identity accidentally becomes the data-access identity | No demo-data roles for the MCP identity; require two-user denial tests |
| User permissions look identical due to inheritance | Verify effective RBAC and direct API behavior before agent testing |
| Proxy breaks OAuth metadata or streaming | Validate external scheme/host, header handling, methods, and timeout behavior |
| Quota or availability blocks AKS | Provide user-run East US 2 preflight and an explicit region override; destroy the sandbox when finished testing |
| Azure-hostname certificate issuance fails or is rate-limited | Validate HTTP-01 early, use CA staging while iterating, and surface issuance failures |
| Teardown leaves objects outside stack ownership | Track Entra/Power Platform IDs, AKS-generated resources, and partial-deployment outputs; verify full lifecycle |

## Official references

Reviewed 2026-12-01; recheck release-specific details during implementation.

1. [Azure MCP OBO deployment guide](https://learn.microsoft.com/azure/developer/azure-mcp-server/how-to/deploy-remote-mcp-server-on-behalf-of)
   - Authentication model, delegated consent, read-only Storage baseline, and
     Copilot Studio OBO settings. Hosting example is Container Apps.
2. [Official OBO sample](https://github.com/Azure-Samples/azmcp-obo-template)
   - Reference identity and server configuration; not an AKS deployment template.
3. [Azure MCP and Copilot Studio walkthrough](https://learn.microsoft.com/azure/developer/azure-mcp-server/how-to/deploy-remote-mcp-server-copilot-studio)
   - Connector schema, OAuth fields, callback URI, and connector credential options.
     Use the OBO guide for downstream authentication, not an app-only baseline.
4. [Copilot Studio MCP connection options](https://learn.microsoft.com/microsoft-copilot-studio/mcp-add-existing-server-to-agent)
   - Streamable HTTP support, onboarding wizard, and custom connectors.
5. [AKS workload identity](https://learn.microsoft.com/azure/aks/workload-identity-overview)
   - Pod identity/federation foundations; workload identity alone does not establish OBO.
6. [Azure MCP delegated API permission reference](https://github.com/microsoft/mcp/blob/main/servers/Azure.Mcp.Server/azd-templates/api-permissions.md)
   - Check selected tools for delegated API support before expanding scope.
7. [Bicep deployment stacks](https://learn.microsoft.com/azure/azure-resource-manager/bicep/deployment-stacks)
   and [known limitations](https://learn.microsoft.com/azure/azure-resource-manager/bicep/deployment-stacks-known-issues)
   - Subscription scope, resource-group lifecycle, delete behavior, implicit
     resource limitations, and lack of Microsoft Graph provider support.
8. [AKS static public IP configuration](https://learn.microsoft.com/azure/aks/static-ip)
   - Public IP attachment and infrastructure identity permissions.
9. [Let's Encrypt certificates with AKS/Application Gateway](https://learn.microsoft.com/azure/application-gateway/ingress-controller-letsencrypt-certificate-application-gateway)
   - Demonstrates HTTP-01 certificates with an Azure-provided hostname.
     This establishes the hostname/certificate approach, not a requirement to
     use Application Gateway or the example's older component versions.
10. [Power Platform CLI admin](https://learn.microsoft.com/en-us/power-platform/developer/cli/reference/admin),
    [Copilot](https://learn.microsoft.com/en-us/power-platform/developer/cli/reference/copilot),
    [connector](https://learn.microsoft.com/en-us/power-platform/developer/cli/reference/connector),
    [auth](https://learn.microsoft.com/en-us/power-platform/developer/cli/reference/auth), and
    [solution](https://learn.microsoft.com/en-us/power-platform/developer/cli/reference/solution)
    - Supported SaaS provisioning, official agent scaffolding/packaging, connector
      reconciliation, authentication, and real solution export/import outside ARM.
