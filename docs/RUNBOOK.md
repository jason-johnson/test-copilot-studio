# Deploy, test, and remove the demo

## Status and boundaries

**Cross-tenant setup is not yet implemented.** The new Power Platform environment
is in a different Entra tenant from the Azure subscription. The user requires
seamless connector SSO; do not treat the commands below as a validated recipe for
that arrangement or run `platform-up` to adopt the existing environment.
See the [cross-tenant feasibility gate](../PLAN.md#cross-tenant-feasibility-gate-2026-12-09).
Copilot Studio multitenant preview does not support MCP/custom-connector delegated
authentication. Azure Lighthouse is a possible management-plane-only design,
not a solution for the current Storage data-plane tests. A design/scope decision
is required before implementation and user-run redeployment.

Implementation is **locally validated and ready for user-run deployment**.
See [local validation](VALIDATION.md) for evidence and unrun cloud gates.
No resources were deployed by the assistant during implementation. The user has
reported successful Azure/AKS deployment, production TLS, and HTTPS/auth-negative/
metadata checks. Actual federation/OBO, certificate renewal, Power Platform
provisioning, connector availability, and authorization isolation must
be verified in your tenant; local checks cannot certify them.

The commands below are user-run. Azure CLI sign-in does not automatically grant
Entra application administration, consent privileges, or Power Platform access.

## Prerequisites

- Node.js 22+, npm, Azure CLI 2.74+, installed Bicep CLI, kubectl, and Helm 3/4.
  Docker is needed only for the local validation/smoke commands.
- Azure public cloud subscription with East US 2 AKS quota for two
  `Standard_D4s_v6` nodes (eight vCPUs total), resource-creation permissions, subscription deployment-stack
  permissions, and permission to assign Azure roles.
- Permission to create/manage Entra apps and service principals and an
  administrator able to grant delegated ARM and Storage consent.
- Copilot Studio/Power Apps licensing, permissions to create custom connectors,
  and DLP policy allowing this endpoint. An existing suitable environment is
  needed only for the manual alternative.
- For automated Power Platform setup: .NET 10 and Power Platform CLI 2.14.1+
  (`pac`), permission to create/delete a dedicated Sandbox environment with
  Dataverse, and sufficient licensed database capacity (normally at least 1 GB
  free for a new Sandbox). Azure CLI/subscription permissions do not grant these.
  The caller also needs an environment-creation license entitlement, unless an
  applicable Power Platform/Dynamics 365 service-admin exemption applies.
  That exemption does not remove Dataverse capacity or agent-use licensing needs.
  An existing environment is no longer required when using `platform-up`.
- An email for ACME certificate contact; pass your supplied email with `--email`.
  It is stored only in ignored local state and the deployed issuer, not source.
- Existing tenant users for the demo. Two users with different effective Azure
  permissions are required to prove authorization isolation; tenant membership
  alone is insufficient. No users are created by these scripts.

This is a disposable public-endpoint sandbox, not a production reference.
AKS uses local admin credentials in a private, ignored kubeconfig for simplicity.
Do not use the generated kubeconfig on a shared machine without appropriate
filesystem protection. Do not expose the backend or disable incoming MCP auth.

## Local checks first

Helm and kubectl must be installed as native executables on the same terminal's
PATH before running `workload`. `npm ci` does not install them, and Docker-based
validation does not make its containerized CLIs available on the host. Check:

```sh
helm version --short
kubectl version --client --output=json
```

If missing, follow the official [Helm installation](https://helm.sh/docs/intro/install/)
and [kubectl installation](https://kubernetes.io/docs/tasks/tools/) instructions.
Use a kubectl minor version supported by your AKS server. The workload command
checks both local tools before fetching credentials or changing deployment state.

```sh
npm ci
npm run validate
npm run smoke
```

`validate` compiles/lints Bicep with an already installed binary (or
`BICEP_BIN=/absolute/path/to/bicep`), runs focused tests, validates OpenAPI,
renders pinned Helm charts, and checks Kubernetes and cert-manager schemas.
The container-based parts download public charts/schemas but do not deploy.
`smoke` starts short-lived local Docker containers only, with no mounted Azure
credentials. Its offline stdio phase lists tools but never calls Azure.

For sample configuration without authentication or Docker:

```sh
npm run validate:static
npm run demo -- render --sample
```

The static validator explicitly excludes Helm/chart/schema/runtime tests; it
must not be treated as a substitute for the complete validation commands.
The lockfile uses public npm registry URLs; installation does not require this
development environment's package feed.

Sample outputs under `.demo/sample` are not deployable state and cannot be used
by the cloud commands.

## Repeatable workflow: one-time setup versus each demo

The CLI now automates Power Platform environment/Dataverse creation, draft-agent
packaging/import, solution-aware connector creation, subsequent endpoint/OAuth
updates, federation refresh, real solution export/import, and owned-environment
deletion. Power Platform is not an ARM resource and is not owned by the Azure stack.

### One-time workstation sign-in and first Power Platform setup

Install [.NET 10](https://dotnet.microsoft.com/download/dotnet/10.0) if needed,
then install the documented CLI version (not needed for local static tests):

```sh
dotnet tool install --global Microsoft.PowerApps.CLI.Tool --version 2.14.1
export PATH="$HOME/.dotnet/tools:$PATH"
npm run demo -- platform-login --name copilotmcp
npm run demo -- platform-up --name copilotmcp
```

PAC 2.14.1 and its .NET runtime are already installed on PATH in the current
development environment; here, start with `platform-login`. The install commands
are for a new workstation.

`platform-login` uses the existing Azure CLI identity through DefaultAzureCredential
without creating a secret. If that authentication method is unsupported by your
tenant, use `platform-login --device-code` and complete the browser sign-in.
Use the same tenant; subsequent commands verify the PAC tenant before mutation.
The profile is named `mcp-copilotmcp`. Sign in again when its session expires.

`platform-up` creates a **dedicated Sandbox with Dataverse**, imports a minimal
agent generated by the official CLI, and creates the OAuth/OBO connector inside
its solution. It supplies only `--macro-region north-america` to PAC, separately
from Azure region `eastus2`. PAC rejects combining `--region` and
`--macro-region`. The legacy `unitedstates` value is retained in saved state
for compatibility, but is not forwarded to PAC. North America permits placement
in the **United States or Canada**, not a guaranteed US-only location.
For another geography, supply
`--platform-macro-region <supported-macro-region>` on first creation. Discover
the tenant's mode and supported locations with
`pac environment-management get-supported-locations --json`.
The environment name includes a saved unique ownership marker. Shared/default
environments are never adopted or modified.

For your already-deployed Azure backend, run only the two `platform-*` commands
above after installing PAC; do not redeploy the working AKS cluster just to add
Dataverse. Switch Power Apps and Copilot Studio to the **printed environment ID**.

Two first-time portal tasks remain for a newly created Power Platform environment:

1. In Power Apps, edit the **already-created** demo connector (do not import a
   duplicate). Verify its Security settings below, enable **Use managed identity**,
   save, and copy the generated redirect URI, issuer, subject, and audience:

   ```sh
   npm run demo -- platform-link --name copilotmcp \
     --redirect-uri "<generated-https-callback>" \
     --issuer "<generated-https-issuer>" \
     --subject "<generated-subject>" \
     --audience "<generated-audience>"
   ```

   This registers and saves federation, preserves platform-generated identity
   settings, and refreshes the connector. If managed identity isn't available,
   stop for a credential decision; no secret fallback is implemented.
2. Open the **already-created** `copilotmcp Azure MCP` agent in Copilot Studio.
   Add that connector's MCP tool with end-user credentials. Each demo user
   creates/signs into their own connection; provide necessary environment/agent
   access under your tenant policy, without removing existing user permissions.

The managed-identity switch and agent-tool binding have no verified public
automation contract in this implementation. They are explicit setup gates, not
silently skipped operations. `up` exits nonzero while federation is unlinked;
neither `up` nor `platform-up` proves the tool was attached or OBO works.
Run the two-user tests before calling the demo ready.

Optionally capture the real configured agent/connector solution:

```sh
npm run demo -- platform-export --name copilotmcp
```

The archive is private and ignored under `.demo/copilotmcp/platform`. Export it
again after changing agent/tool bindings. Full platform deletion also exports
the linked solution before deleting; an export failure stops deletion.

### Normal deploy/test/remove/redeploy cycle

After that first setup, use:

```sh
npm run demo -- up --name copilotmcp --confirm copilotmcp
```

`up` checks PAC authentication and native Helm/kubectl first, then deploys Azure,
grants reviewed delegated consent, installs the workload with production TLS,
verifies HTTPS, and reconciles Power Platform. Saved email/user IDs are reused;
on a fresh checkout pass them as in the detailed deploy instructions below.
It does not repeat the portal wizard or overwrite agent customizations in a
retained environment. It updates the connector's hostname, tenant, client/server
IDs and scope and reapplies saved federation to the newly created client app.
An authorized administrator is needed when new app registrations need consent.
For first-ever certificate testing, the separate staging commands below remain
available; `up` intentionally requests production TLS.

For frequent demos, remove Azure while deliberately retaining the configured
Power Platform environment and user connections:

```sh
npm run demo -- down --name copilotmcp --confirm copilotmcp --keep-platform
```

Then run `up` again next time. Dataverse still occupies licensed capacity;
`--keep-platform` is an explicit retention choice, not complete teardown.
User reauthentication, consent-policy changes, and actual permission tests
cannot be replaced by stored configuration.

For full cleanup of both platforms:

```sh
npm run demo -- down --name copilotmcp --confirm copilotmcp
```

This snapshots the linked solution, deletes **only the script-owned Sandbox**
(including its agents, connectors, and connections), confirms it is gone, then
destroys Azure/Entra. If platform deletion fails, Azure cleanup doesn't proceed;
fix the error or deliberately use `--keep-platform` to remove Azure first.
All content in this dedicated environment is disposable, including content
someone added manually. Native `destroy` remains Azure/Entra-only for compatibility.

For independent Power Platform cleanup, use `platform-down --confirm copilotmcp`.
A missing recorded environment is reconciled without deleting unrelated objects.
Uncertain create requests retain their ownership marker; inspect PAC/admin-center
operations before using `platform-up --retry-create`, rather than risking duplicates.

### Cold restore after full deletion

`platform-up` automatically imports the last real captured solution when available;
otherwise it scaffolds a fresh agent. To supply another **real export of this
demo's `mcp_copilotmcp` solution**, use:

```sh
npm run demo -- platform-up --name copilotmcp \
  --solution-file "/absolute/path/to/real-solution.zip" \
  --settings-file "/absolute/path/to/deployment-settings.json"
```

The settings file is optional; use it for imported connection references and
environment variables. A full environment recreation can generate a different
connector identity: repeat `platform-link` with its new generated values and
create the users' connections again. Old federation is **never** reused across
environment IDs. A real solution can restore agent/tool definitions, but cannot
restore user OAuth sessions or guarantee managed-identity portability.
Keep ignored state and real exports securely backed up; do not commit them.

## 1. Select the target and preflight

```sh
az login
az account set --subscription "<subscription-id>"
az account show --output table
npm run demo -- preflight --name copilotmcp
```

The CLI uses `az account show` for subscription and tenant, defaults the location
to `eastus2`, and prints the target. `--subscription <UUID>` and `--tenant <UUID>`
are optional checks/overrides. The active Azure CLI tenant must match: Graph
operations are tenant-scoped, not resource-group scoped. No `azd auth` is needed.

Review the printed vCPU quota and AKS versions. Check SKU availability with:

```sh
az vm list-skus --location eastus2 --size Standard_D4s_v6 --all \
  --query "[].{Name:name,Restrictions:restrictions}" --output json
```

Check the restrictions, not just whether a SKU is listed: `--all` includes
restricted sizes. The default is two `Standard_D4s_v6` nodes. Current
[AKS system-pool requirements](https://learn.microsoft.com/azure/aks/use-system-pools#system-and-user-node-pools)
specify at least four vCPUs per VM and two system nodes. Use `--vm-size` to
select another eligible size; `--nodes` accepts two or three. SKU eligibility,
regional capacity, and available family/total-vCPU quotas are separate checks.

Also verify effective role-assignment/stack/Entra permissions and the chosen
Power Platform environment. The preflight does not certify administrator
privileges or assign roles. If a provider is unregistered, register it yourself
after reviewing the need; the preflight does not change subscription settings.

## 2. Deploy infrastructure and configure secretless server identity

Choose a unique 3-18 character lowercase alphanumeric demo name. Reuse that name
on all commands. Everything in its dedicated `-infra`, `-a`, `-b`, and AKS
node resource groups is disposable. Never add shared resources to those groups.

```sh
npm run demo -- deploy --name copilotmcp \
  --email "<your-contact-email>" \
  --user-a "<existing-user-a-object-id>" \
  --user-b "<existing-user-b-object-id>"
```

User IDs are optional: omit both to provision fixtures without changing user
access. Supplying them grants User A Reader on group A and Storage Blob Data
Reader on account A, with corresponding assignments for B. It does not remove
or change existing assignments. Do not give the MCP app any demo-data roles.

The command:

1. Resolves/records subscription, tenant, email, and deployment parameters.
2. Refuses to adopt unrelated groups/stacks.
3. Creates/updates a subscription-scoped deployment stack from Bicep.
4. Creates two synthetic Storage accounts and empty private `demo` containers.
5. Creates/reconciles tagged single-tenant client/server Entra apps and their
   service principals, outside the stack.
6. Exposes `api://<server-app-id>/Mcp.Tools.ReadWrite`, preauthorizes the
   connector client, and configures delegated ARM/Storage permissions.
7. Federates the server app directly with the AKS OIDC issuer and subject
   `system:serviceaccount:azure-mcp:azure-mcp`, audience
   `api://AzureADTokenExchange`.
8. Renders deployment and connector artifacts into ignored `.demo/<name>`.

The server uses Microsoft.Identity.Web 4.6.0's `SignedAssertionFilePath` with
`SignedAssertionFileDiskPath` pointing at the workload-identity projected token.
The service-account annotation references the **server app ID**, not a
data-access managed identity. This is the server application's OBO credential;
downstream Azure tokens remain delegated to each user.

The selected MCP image is `4.0.0-beta.11`, pinned by registry digest in
[versions](../config/versions.json). Its incoming auth stays enabled and its
outgoing strategy is `UseOnBehalfOf`. Resource caching and external proxy tools
are disabled to make the two-user test easier to reason about.

### Partial failure and reruns

State is saved atomically after significant steps. A failed operation exits
nonzero with its error; it is not treated as a successful deployment.

- Graph app/service-principal propagation may require waiting and rerunning
  `identity`; no broad retry hides consent/policy errors.
- App creation includes an ownership tag in the initial request. Reruns can
  discover a tagged app if the response was lost before local state was saved.
- State under `.demo/<name>/state.json` must stay with this deployment. Back it
  up securely; do not commit it. Changing subscription or tenant is rejected.
- Existing app names without the expected ownership tag are never adopted.
- If an Azure stack deployment fails before outputs are captured, inspect
  `az stack sub show --name <name>` and its deployment error. The stack is still
  the owner of its managed resources; use the teardown process rather than
  deleting random resources.
- If AKS reports that a VM size is not allowed, choose an eligible size from its
  response and check quota. For the reported East US 2 restriction on
  `Standard_D2s_v5`, `Standard_D4s_v6` is an allowed four-vCPU alternative.
  Repeat your original deploy command, retaining email and user IDs, and add
  `--vm-size Standard_D4s_v6 --nodes 2`. If the failed attempt left an owned
  stack, review it and add `--confirm copilotmcp` (or your exact demo name).
  Do not delete the local state or create a different stack just to retry.

```sh
npm run demo -- identity --name copilotmcp
```

Do not blindly rerun `deploy` after editing Bicep: `deleteAll` can delete resources
removed from the template during an update. Review the template and current
stack resource list first. Updating an existing owned stack requires explicit
confirmation:

```sh
npm run demo -- deploy --name copilotmcp --confirm copilotmcp
```

The script supplies Azure CLI's noninteractive confirmation only after its own
ownership and update-confirmation checks pass.

## 3. Grant reviewed delegated consent

Review the server app's delegated API permissions in Entra:

- Azure Resource Manager `user_impersonation` for account discovery.
- Azure Storage `user_impersonation` for container reads.
- The client app's delegated MCP scope.

The exact app IDs and scope IDs match the official OBO template. Despite the
name `Mcp.Tools.ReadWrite`, the server exposes only read-only Storage tools;
Azure RBAC still controls access. Preauthorization does not grant users resource
permissions or eliminate the need for downstream consent.

An authorized administrator can run:

```sh
npm run demo -- consent --name copilotmcp
```

Alternatively grant consent in Entra admin center for the two app IDs in local
state. Stop on Conditional Access or consent-policy errors; do not switch to
app-only auth.

## 4. Deploy the workload and get a trusted certificate

Install the prerequisites and deploy with ACME staging first:

```sh
npm run demo -- workload --name copilotmcp
```

This fetches admin credentials into `.demo/<name>/kubeconfig`, installs pinned
Traefik and cert-manager Helm releases, applies the workload/network policy,
and waits for the pod and staging certificate.

The public hostname comes from the Azure public IP; no domain purchase,
custom DNS records, or DNS zone is needed. A Standard static IP belongs to the
stack, not a Kubernetes-created public IP. Certificate issuance uses HTTP-01.
Port 80 has no MCP application route; only ACME challenge routing is needed.

After staging succeeds, request a production-trusted certificate:

```sh
npm run demo -- workload --name copilotmcp --production &&
npm run demo -- verify --name copilotmcp
```

Staging and production use different issuer names and ACME account secrets.
Promotion changes the Certificate's issuer reference to trigger reissuance;
the script waits for a Ready condition matching its current generation rather
than accepting the previous staging certificate.

`verify` checks trusted HTTPS, rejection of missing/malformed credentials, and
external OAuth protected-resource metadata. It does **not** prove OBO.

Do not call Copilot Studio with an untrusted staging certificate. Do not disable
TLS verification. Repeated rebuilds can hit CA rate limits, and Azure-provided
hostnames are not guaranteed reusable after full deletion.

### Proxy/network assumptions

Traefik terminates TLS and does not trust forwarded headers supplied by arbitrary
internet clients. It generates forwarding headers for MCP. The MCP server's
forwarded-header and HTTPS-redirection settings are enabled/disabled respectively
for this TLS-terminating design, following the official server's configuration
switches.

An ingress NetworkPolicy allows MCP port 8080 only from the dedicated ingress
namespace. Backend HTTP crosses the cluster network; it is not end-to-end TLS.
Egress allows cluster DNS and public HTTPS for Entra/ARM/Storage, while blocking
private ranges and link-local IMDS. This is intentionally not an FQDN allowlist.
Node image pulls/monitoring have separate infrastructure networking.

Do not place other workloads in the ingress namespace. Pod logs go to the
configured Log Analytics workspace; MCP telemetry export and ingress access
logging are disabled. Keep log level at Warning; never enable request-body,
authorization-header, or token logging during the demo.

## 5. Set up the Copilot Studio custom connector

Power Platform is the Microsoft SaaS environment that holds the agent,
connector, and user connections. It is separate from the Azure subscription.
Use the repeatable workflow above to provision a dedicated Dataverse environment,
agent, and connector. There is no additional Power Platform container on AKS.

**The manual import steps below are a fallback for an existing separately managed
environment. Do not import/create a second connector or agent after `platform-up`.**
For an automatically created connector, use the security table and generated
federation fields here, but register them with `platform-link` so future deployments
can reuse them.

1. In Power Apps, create a custom connector by importing
   `.demo/<name>/connector.yaml`.
2. Review General: scheme HTTPS, host is the generated FQDN (no `https://`
   prefix in the Host field), base path `/`.
3. Confirm the POST `/` operation carries
   `x-ms-agentic-protocol: mcp-streamable-1.0`.
4. Set Security using `.demo/<name>/connector-settings.json`:

   | Field | Value |
   | --- | --- |
   | Authentication | OAuth 2.0 |
   | Identity provider | Azure Active Directory |
   | Client ID | Connector **client** app ID |
   | Tenant | Deployment tenant ID |
   | Resource URL | MCP **server** app ID |
   | Scope | `<server-app-id>/.default` |
   | Enable on-behalf-of login | `true` |
   | Credential / secret option | **Use managed identity** |

5. Save/create the connector. Copy its generated Web redirect URI and the
   managed-identity federation issuer, subject, and audience exactly.
6. Add them to the client app:

   ```sh
   npm run demo -- connector --name copilotmcp \
     --redirect-uri "<generated-https-callback>" \
     --issuer "<generated-https-issuer>" \
     --subject "<generated-subject>" \
     --audience "<generated-audience>"
   ```

7. Save/retest the connector and create a connection as the intended user.

If **Use managed identity** is unavailable, stop and discuss a connector client
secret. A short-lived connector secret would authenticate the connector app,
not the user, and would not by itself change the server's OBO flow. No secret
fallback is included or preapproved here.

Create the agent in Copilot Studio, select **Tools -> Add a tool**, and add this
connector. Confirm tool discovery. Configure end-user credentials, not a shared
maker connection. Agent sign-in and connector authorization are separate layers;
confirm the test-chat authentication options available in your environment.

Suggested agent instructions:

> Use the Azure MCP connector for read-only Storage questions. Use the user's
> explicitly supplied subscription, resource group, and account. Do not assume
> access to other scopes, invent tool results, or conceal authorization failures.
> Explain denied access accurately. Do not suggest shared keys or elevated roles
> to bypass a denial.

No Power Platform solution export is fabricated by the repository. Export a
real solution/agent after configuring it, if desired; review it for credentials
or user-specific connections before committing any sanitized artifact.

## 6. Prove OBO and permission isolation

Use the outputs from `.demo/<name>/state.json`. Open separate browser profiles
for two existing users, with independent Power Platform connections and chat
sessions. Do not merely switch the displayed chat identity while retaining the
maker's connector connection.

First verify effective access directly for each user. The following commands
are **not** part of local implementation validation:

```sh
az login --tenant "<tenant-id>"
az account set --subscription "<subscription-id>"
az storage container show --auth-mode login \
  --account-name "<allowed-account>" --name demo
az storage container show --auth-mode login \
  --account-name "<other-users-account>" --name demo
```

Wait for new role assignments to propagate. The permitted read must succeed;
the cross-scope exact read must fail with an actual authorization denial.
Check inherited roles and group memberships if both succeed. Do not remove
existing roles; select another existing user instead. If no such pair exists,
report isolation as unverified, not passed.

In Copilot Studio test chat, explicitly ask:

1. "Use `storage_account_get` to discover storage accounts in subscription
   `<subscription-id>`, resource group `<my-demo-group>`."
2. "Use `storage_blob_container_get` for account `<my-demo-account>`,
   container `demo`."
3. Repeat the exact container read against the other account.
4. Repeat all steps in the other user's independent session.

`storage_account_get` uses Azure Resource Graph, which can return a filtered or
empty result and may lag newly created accounts. Do **not** use that alone as
the denied-access proof. The exact `storage_blob_container_get` data-plane read
is the denial test. The Blob Data Reader assignments in the fixtures support it.

Capture a redacted results table with user label, tool, requested scope,
success/actual error, timestamp, and available correlation/request IDs. Confirm
the actual tool invocation and downstream response, not just the agent's text.
Use Entra non-interactive sign-in logs for the server app's downstream ARM or
Storage token exchange and available Azure diagnostic evidence to confirm user
identity. Never copy raw access tokens into logs, files, shell history, or chat.

Also run the missing-token check, restart the pod, reauthenticate connections,
and repeat user switching. Wrong-tenant/audience checks require deliberately
acquired test tokens from an approved client; do not paste them into shell
arguments. Those tests are manual and not automatically passed by `verify`.

## Troubleshooting

**`The user does not have a license that allows environment creation`:**
Power Platform has rejected the caller's creation entitlement, not an AKS or
region setting. Have a tenant administrator review the account's assigned
licenses/service plans in the [Microsoft 365 admin center](https://admin.microsoft.com)
and verify available Dataverse database capacity and environment-creation policy
in the [Power Platform admin center](https://admin.powerplatform.microsoft.com).
Azure subscription Owner and ordinary Microsoft 365 licensing are not sufficient.

Microsoft [documents an environment-creation license exemption for service
administrators](https://learn.microsoft.com/en-us/power-platform/admin/create-environment#who-can-create-environments),
including Power Platform and Dynamics 365 admins, for Sandbox creation (not
standard trials). If you already hold such a role, verify it is active and that PAC
is authenticated as the intended account. Do not assign a broad admin role merely
to work around licensing. Sandbox creation still requires at least 1 GB of free
Dataverse database capacity; using the agent requires its own applicable licenses.

After the administrator resolves the entitlement, check `pac admin list` and
any pending provisioning operations before retrying `platform-up --retry-create`.
The script does not purchase licenses, assign admin roles, or silently change
the Sandbox into an expiring trial/developer environment.

If creation reports `macroRegion 'unitedstates' is not valid` or
`Must provide only one of --region or --macro-region or neither`, update this
checkout. The script now supplies only `--macro-region north-america`,
including for saved state created before this fix. After confirming with
`pac admin list` that the failed attempt created no environment, rerun:

```sh
npm run demo -- platform-up --name copilotmcp --retry-create
```

The retry preserves the saved ownership marker. Do not remove state or bypass
an uncertain-create guard without inspecting the tenant; an empty list alone
does not establish that a previous asynchronous operation has finished.

If `platform-up` reports `Expected a PAC JSON array`, update this checkout and
rerun `platform-up`; no new sign-in or `--retry-create` is needed for this error.
PAC 2.14.1 emits no JSON for an empty environment list. The script now reports
that explicitly and proceeds to initial provisioning; unexpected nonempty JSON
is still rejected. This parsing error occurs before environment creation.

Use the deployment-specific kubeconfig, never the default context:

```sh
kubectl --kubeconfig .demo/copilotmcp/kubeconfig -n azure-mcp get pods
kubectl --kubeconfig .demo/copilotmcp/kubeconfig -n azure-mcp describe deployment azure-mcp
kubectl --kubeconfig .demo/copilotmcp/kubeconfig -n azure-mcp logs deployment/azure-mcp
kubectl --kubeconfig .demo/copilotmcp/kubeconfig -n azure-mcp get certificate,certificaterequest,order,challenge
```

- **Pod fails:** inspect startup logs and events; confirm projected token mount,
  SA client ID, pod label, file permissions, and pinned image compatibility.
  The .NET bundle needs executable writable `/tmp` storage and
  `DOTNET_BUNDLE_EXTRACT_BASE_DIR=/tmp/.net`; keep the root filesystem read-only.
  Ephemeral ASP.NET DataProtection-key warnings can occur with this disposable
  configuration; it does not provide persistent keys or multi-replica sessions.
- **`helm` / `kubectl` not found or `spawnSync ... ENOENT`:** install the native
  executable and check its version from the same terminal. A successful
  Docker-based local validation does not satisfy this host prerequisite.
  Retry `workload`; run `verify` only after it succeeds. `fetch failed` after an
  interrupted workload does not establish an OAuth or OBO problem.
- **AADSTS/consent error:** verify issuer (including trailing slash), subject,
  audience, client/server app IDs, downstream permissions, and admin consent.
- **HTTPS metadata says HTTP:** inspect trusted ingress forwarding and compare
  the returned resource URL with the actual public endpoint.
- **Certificate pending:** inspect HTTP-01 challenge routing, public DNS,
  port 80 reachability, and CA rate limits. Do not use TLS bypasses.
- **Tool missing:** verify the pinned release, storage namespace/read-only flags,
  and connector tool discovery.
- **403:** distinguish consent/token exchange from ARM/Storage RBAC denial;
  inspect effective user access rather than adding roles to the pod identity.
- **401 after redeploy:** refresh generated connector settings, callback,
  federation, and user connections for the new app IDs/issuer/endpoint.

## 7. Destroy and recreate

Review the exact subscription and stack's managed resources first:

```sh
az stack sub show --name copilotmcp --subscription "<subscription-id>"
npm run demo -- destroy --name copilotmcp \
  --subscription "<subscription-id>" --confirm copilotmcp
```

`--confirm` is deliberate deletion approval for that exact name. The command
checks stack ownership, deletes the stack with `deleteAll`, verifies dedicated
groups are gone, and removes tagged client/server apps and their service
principals. All groups are disposable: deleting a managed group also deletes
objects someone manually added inside it.

AKS normally removes its generated node resource group on deletion. Stack
ownership does not track those implicit resources individually. If deletion
fails or a group remains, the command stops; investigate resource locks,
out-of-sync state, and residual disks/IPs. Never automatically bypass stack
out-of-sync checks or delete unrelated groups. Do not use `detachAll` for a
normal cleanup, since it leaves resources running.

For script-owned Power Platform resources, `down` or `platform-down` removes
the dedicated environment and its contents; use `--keep-platform` only when
retention is intentional. For a manually managed external environment, separately
remove the Copilot Studio agent, custom connector, and every user's connection.
These are not stack-managed.
App deletion removes its federation/credentials; check consent grants if cleanup
was interrupted. Check Azure for residual billable resources and Power Platform
for retained capacity usage. The script does not claim that billing has stopped.

If `destroy` fails with Microsoft Graph `Authorization_RequestDenied`, distinguish
Azure cleanup from Entra cleanup: the script removes the Azure stack and checks
resource groups before deleting applications/service principals. Verify what
remains instead of assuming AKS is still running.

The script's owner tags do not grant Entra ownership or deletion rights. An
authorized Entra application administrator (for example, Cloud Application
Administrator or Application Administrator) may need to remove the exact demo
app registrations and associated enterprise applications. Verify their IDs
against private saved state, not display names alone; preserve unrelated apps.
This is separate from the Power Platform licensing requirement and does not
require granting the operator Global Administrator. After authorized cleanup,
rerun `destroy` to verify absence and finalize local state.

Local generated files and kubeconfig remain ignored for audit; securely remove
the specific `.demo/<name>` directory when no longer needed. Full redeployment
creates/reconciles new apps and needs refreshed consent, connector settings,
federation, user connections, and certificates. Re-run the same acceptance tests
after the full destroy/recreate cycle.
