targetScope = 'subscription'

@minLength(3)
@maxLength(18)
@description('Lowercase alphanumeric demo name. Never point this stack at shared groups.')
param name string = 'copilotmcp'
param location string = 'eastus2'
param vmSize string = 'Standard_D4s_v6'
@minValue(2)
@maxValue(3)
param nodeCount int = 2
@description('Optional existing tenant user object IDs, one per demo scope. No users are created.')
param userA string = ''
param userB string = ''

var tags = {
  project: 'copilot-studio-aks-obo'
  demo: name
}

resource infrastructure 'Microsoft.Resources/resourceGroups@2024-03-01' = {
  name: '${name}-infra'
  location: location
  tags: tags
}
resource groupA 'Microsoft.Resources/resourceGroups@2024-03-01' = {
  name: '${name}-a'
  location: location
  tags: tags
}
resource groupB 'Microsoft.Resources/resourceGroups@2024-03-01' = {
  name: '${name}-b'
  location: location
  tags: tags
}
module cluster 'cluster.bicep' = {
  name: '${name}-cluster'
  scope: infrastructure
  params: {
    name: name
    location: location
    tags: tags
    vmSize: vmSize
    nodeCount: nodeCount
  }
}
module fixtureA 'storage.bicep' = {
  name: '${name}-storage-a'
  scope: groupA
  params: {
    name: 'st${uniqueString(subscription().id, name, 'a')}'
    location: location
    tags: tags
    userId: userA
  }
}
module fixtureB 'storage.bicep' = {
  name: '${name}-storage-b'
  scope: groupB
  params: {
    name: 'st${uniqueString(subscription().id, name, 'b')}'
    location: location
    tags: tags
    userId: userB
  }
}

output resourceGroup string = infrastructure.name
output aksName string = cluster.outputs.aksName
output nodeResourceGroup string = cluster.outputs.nodeResourceGroup
output publicIpName string = cluster.outputs.publicIpName
output fqdn string = cluster.outputs.fqdn
output oidcIssuer string = cluster.outputs.oidcIssuer
output fixtureA object = { resourceGroup: groupA.name, account: fixtureA.outputs.account }
output fixtureB object = { resourceGroup: groupB.name, account: fixtureB.outputs.account }
