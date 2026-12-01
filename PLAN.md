# Copilot Studio + Azure MCP on AKS: OBO demo plan

## Goal and scope

Create a repeatable demo in which a Copilot Studio agent calls the official
Azure MCP Server running in an AKS pod. Azure operations must execute on behalf
of the signed-in user, respecting that user's Azure permissions.

Copilot Studio is Microsoft-hosted SaaS: we configure an environment, agent,
connector, and user connections there; we do not install Copilot Studio on AKS.

This is a planning document, not approval to provision resources or grant consent.
Update checkboxes and record decisions as work proceeds.

## Decisions and open questions

| Item | Decision / status |
| --- | --- |
| Demo | Read-only Azure Storage discovery; two users with different permissions |
| Infrastructure as code | Bicep for Azure resources; Kubernetes manifests for the workload |
| Hosting | New AKS deployment; Azure MCP container in a pod |
| Endpoint | Public HTTPS, protected by Microsoft Entra OAuth |
| Initial channel | Copilot Studio test chat; publishing to another channel is separate scope |
| Access prerequisites | User reports Azure, Entra, and Copilot Studio prerequisites are available; verify effective permissions in phase 0 |
| Tenant model | Proposed: one tenant for users, apps, Azure, and Power Platform |
| Subscription / region | TBD before provisioning; check quota and regional service availability |
| Power Platform environment | TBD; confirm environment permissions, capacity, and DLP policy |
| DNS / TLS | TBD: hostname, DNS ownership, certificate issuer, renewal, and AKS ingress implementation |
| Cost / lifetime | TBD: spending ceiling, cluster size, shutdown/deletion date, and resource owner |
| Connector credentials | Prefer connector-managed identity/federation if available; otherwise explicitly approve a short-lived client secret |
| MCP release | TBD: pin a tested OBO-capable image tag and digest; record any preview/beta dependency |
| Owners / demo date | TBD |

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
4. **Demo users**: receive distinct, narrowly scoped Azure RBAC assignments.
   OAuth consent permits delegation; it does not grant Azure resource access.
5. **AKS infrastructure identities**: cluster, kubelet, and ingress identities
   have infrastructure duties only, separate from the MCP server credential.

The official OBO sample uses a user-assigned managed identity as a federated
credential for the server app. Moving that pattern to AKS requires proving the
complete credential chain. Enabling AKS workload identity alone is not OBO.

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
- If neither works with the selected image, stop and discuss a supported
  certificate credential or a server-version change. Do not silently substitute
  app-only authentication or change hosting to Container Apps.
- Verify one delegated Azure tool call succeeds and another is denied according
  to the user's RBAC, before investing in the full demo polish.

## Work tracker

`[ ]` pending; `[x]` complete. Record blockers beneath the affected item.

### Phase 0 - Confirm prerequisites and boundaries

- [ ] Record subscription, tenant, region, resource naming, owner, budget, and cleanup date.
- [ ] Confirm Azure resource-creation permissions and permission to assign demo RBAC roles.
- [ ] Confirm Entra app-registration permissions and an administrator available
  to review/grant the required delegated consent. Subscription Owner alone does
  not grant Entra administration rights.
- [ ] Confirm Copilot Studio/Power Apps licensing, capacity, environment access,
  custom-connector permissions, DLP policy, and availability of MCP tooling.
- [ ] Confirm both demo users can access the environment and test chat, without
  relying on shared maker credentials or production accounts.
- [ ] Choose DNS/TLS and a currently supported AKS ingress implementation.
  Do not assume a public IP alone provides a trusted HTTPS endpoint.
- [ ] Confirm local tooling: Azure CLI/Bicep, kubectl, and the selected manifest
  deployment tooling. Add Power Platform tooling only if needed for export/import.

**Exit:** prerequisites verified; deployment parameters and demo boundaries agreed.

### Phase 1 - Define and validate the authentication contract

Depends on phase 0.

- [ ] Inspect the selected Azure MCP release and official OBO sample; record
  image digest, startup flags, configuration keys, port, MCP path, and session behavior.
- [ ] Limit tools to the `storage` namespace and enable `--read-only`.
  The reference startup uses `--transport http --outgoing-auth-strategy
  UseOnBehalfOf --mode all --read-only --namespace storage`; verify against the pinned release.
- [ ] Identify the exact discovery/read tools for the demo and their downstream
  APIs. Separate ARM management-plane access from Storage data-plane access.
- [ ] Define server app scope, accepted audience/issuer/tenant, client delegated
  permission, preauthorization, and downstream delegated permissions.
- [ ] Review the sample's ARM and Storage delegated permissions; include only
  what the selected tools require, and obtain the necessary admin consent.
- [ ] Select and validate the AKS server-credential chain described above.
  Record each federation issuer, subject, and audience; distinguish Kubernetes
  service-account federation from managed-identity-to-server-app federation.
- [ ] Verify token/audience and credential compatibility using a minimal
  deployed pod and a supported MCP client before completing later phases.
  Reuse this deployment in phase 2 rather than building a throwaway second stack.

**Exit:** successful user-delegated Azure call from an AKS-hosted MCP server,
with a documented credential chain. Block subsequent integration if this fails.

### Phase 2 - Make the Azure and AKS deployment reproducible

Infrastructure work needed for phase 1 can proceed after phase 0; finalizing
the workload configuration depends on phase 1.

- [ ] Create parameterized Bicep for the demo resource group, AKS, networking,
  required identities, public endpoint resources, and monitoring.
- [ ] Enable AKS OIDC issuer and workload identity; configure namespace,
  service account, federation, annotations, and pod labels as required by the
  validated credential chain.
- [ ] Automate Entra application/service-principal setup with supported
  Bicep Microsoft Graph tooling or explicit, repeatable CLI steps. Document
  admin-consent and generated callback-URI steps that remain manual.
- [ ] Add Kubernetes Deployment, ClusterIP Service, ingress/gateway routing,
  and non-secret configuration. Start with one replica; verify MCP session
  requirements before adding replicas.
- [ ] Pull the official image from
  `mcr.microsoft.com/azure-sdk/azure-mcp`, pinned by digest. No custom build or
  ACR is required unless policy or a proven technical constraint demands it.
- [ ] Configure CPU/memory requests and limits, supported health probes,
  non-root execution where supported, and no unnecessary privileged access.
- [ ] Configure trusted TLS and renewal, appropriate streaming/timeouts, and
  forwarding of required MCP headers and HTTP methods.
- [ ] Validate external HTTPS URLs in OAuth metadata. Review proxy trust and
  forwarded-header settings explicitly; do not copy the Container Apps
  `DANGEROUSLY_*` settings without assessing the AKS network boundary.
- [ ] Block direct public access to the pod/service. Restrict internal backend
  traffic and decide whether ingress-to-pod TLS is required; that traffic is
  not necessarily confined to one pod on AKS.
- [ ] Provide necessary outbound access to Entra, image registry, ARM, selected
  Storage endpoints, and monitoring; avoid undocumented broad firewall changes.
- [ ] Enable useful pod/ingress logs and Entra sign-in diagnostics without
  recording access tokens, authorization headers, secrets, or sensitive tool output.
- [ ] Capture non-secret deployment outputs and verify rerunning deployment is safe.

**Exit:** reproducible AKS deployment, healthy pod, trusted HTTPS endpoint, and
working OBO with no app-only fallback or demo-data RBAC granted to the MCP identity.

### Phase 3 - Prepare controlled demo resources and users

Depends on phase 0 and the tool/API choices from phase 1.

- [ ] Create synthetic Storage resources in isolated demo resource groups.
- [ ] Define an access matrix, preferably one permitted resource group per
  user, with neither user authorized to read the other's resource.
- [ ] Assign management-plane Reader only at the required scopes. Add Storage
  data-plane reader roles only if the selected tools actually read blob data.
- [ ] Check inherited roles and group memberships: a subscription-wide Reader
  or Owner assignment would invalidate the intended denied-access demonstration.
- [ ] Verify each user's allowed and denied operations directly against the
  same Azure API before testing through MCP; wait for RBAC propagation.
- [ ] Select one exact cross-scope read that reliably returns an authorization
  denial. Discovery/list APIs can filter results or return an empty list, which
  alone is insufficient proof of a denied operation.

**Exit:** documented expected results for both users and no production data.

### Phase 4 - Configure Copilot Studio and the MCP connector

Depends on phases 1-3.

Use the custom-connector path initially because the Azure MCP OBO walkthrough
documents its explicit OBO settings. The newer MCP onboarding wizard is an
alternative only after validating equivalent authentication and per-user behavior.

- [ ] Create the agent and connector in the selected Power Platform environment.
- [ ] Define the actual MCP route in connector OpenAPI with
  `x-ms-agentic-protocol: mcp-streamable-1.0`. Use Streamable HTTP, not legacy SSE.
- [ ] Configure OAuth 2.0 / Azure Active Directory using the connector client
  app ID and the selected tenant.
- [ ] Set **Enable on-behalf-of login** to `true`, **Resource URL** to the
  server app client ID, and **Scope** to `<server-app-client-id>/.default`,
  as documented in the Azure MCP OBO guide. Verify these values against the
  deployed app's identifier URI and accepted token audience.
- [ ] Configure connector-managed identity and its client-app federated
  credential if available. Otherwise approve, securely configure, and track
  expiration/deletion of a short-lived client secret. Never commit credentials.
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
- [ ] Write the demo runbook: prerequisites, exact prompts/tool calls, expected
  outputs, recovery steps, and teardown. Keep live tokens/secrets out of evidence.

## Acceptance tests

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

A conversational answer alone does not pass: confirm the actual tool call,
downstream result, and relevant identity evidence.

## Proposed implementation deliverables

Create these during implementation, not as part of this planning-only change:

- Bicep infrastructure and non-secret parameter examples.
- Kubernetes workload/service/ingress configuration.
- Repeatable Entra setup steps and a consent checklist.
- Connector OpenAPI plus redacted configuration/export instructions.
- Agent configuration or solution export where supported.
- Demo runbook, acceptance-test results, and cleanup instructions.

## Cleanup checklist

- [ ] Remove demo agent, user connections, connector, and any solution artifacts
  created for this demo.
- [ ] Revoke/delete connector credentials, federated credentials, delegated
  grants, app registrations, and service principals created for this demo.
- [ ] Remove demo RBAC assignments and synthetic Storage resources.
- [ ] Delete dedicated AKS/Azure resources, including relevant node resource
  group resources, public IPs, disks, monitoring, and identities through the
  supported teardown process. Preserve shared resources.
- [ ] Remove demo DNS records/certificates and check for ongoing Azure or
  Power Platform charges.

Deleting an Azure resource group does not remove Entra or Power Platform objects.

## Risks to resolve early

| Risk | Mitigation / stop condition |
| --- | --- |
| Selected server credential configuration is incompatible with AKS | Phase 1 is a go/no-go gate; explicitly agree any credential/version change |
| OBO-capable image is preview/beta | Record exact release and limitations; approve demo use before deployment |
| Tenant policy blocks consent, connectors, or user connections | Validate in phase 0 with the appropriate administrators |
| Managed identity accidentally becomes the data-access identity | No demo-data roles for the MCP identity; require two-user denial tests |
| User permissions look identical due to inheritance | Verify effective RBAC and direct API behavior before agent testing |
| Proxy breaks OAuth metadata or streaming | Validate external scheme/host, header handling, methods, and timeout behavior |
| Cost or quota blocks AKS | Agree budget and SKU/region first; set a cleanup date |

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
