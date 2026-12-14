local Proxy = module("lib/Proxy")
local Tunnel = module("lib/Tunnel")
vRP = {}
Proxy.addInterface("vRP", vRP)
tvRP = {}
Tunnel.bindInterface("vRP", tvRP)
vRPclient = Tunnel.getInterface("vRP")

-- user_id do jogador
function vRP.getUserId(source)
  return 1
end

function vRP.getUserSource(user_id)
  return 1
end

function tvRP.updatePos(x, y, z)
end

function vRP.hasPermission(user_id, perm)
  return false
end
