local Tunnel = module("vrp", "lib/Tunnel")
local Proxy = module("vrp", "lib/Proxy")
vRP = Proxy.getInterface("vRP")
vRPclient = Tunnel.getInterface("vRP")
src = {}
Tunnel.bindInterface("exemplo", src)
vCLIENT = Tunnel.getInterface("exemplo")

local uid = vRP.getUserId(1)

-- compra um item
function src.comprar(item, amount)
  local user_id = vRP.getUserId(source)
  Wait(100)
  vCLIENT.abrir(source, {})
  return true
end

AddEventHandler("exemplo:pagar", function(valor)
  local ped = PlayerPedId()
end)

exports("Saldo", function(user_id)
  return 0
end)
