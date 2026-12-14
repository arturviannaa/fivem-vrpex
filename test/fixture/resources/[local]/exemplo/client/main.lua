local Tunnel = module("vrp", "lib/Tunnel")
local Proxy = module("vrp", "lib/Proxy")
vRP = Proxy.getInterface("vRP")
src = {}
Tunnel.bindInterface("exemplo", src)
vSERVER = Tunnel.getInterface("exemplo")

function src.abrir(dados)
end

CreateThread(function()
  local ok = vSERVER.comprar("pao", 2)
  vSERVER.naoExiste()
  vRP.giveMoney(1, 100)
  TriggerServerEvent("exemplo:pagar", 10)
  TriggerServerEvent("exemplo:semHandler")
  local id = GetPlayerIdentifiers(1)
end)

RegisterNUICallback("comprar", function(data, cb)
  cb({ ok = true })
end)
