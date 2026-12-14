tvRP = {}
Tunnel.bindInterface("vRP", tvRP)
Proxy.addInterface("vRP", tvRP)
vRPserver = Tunnel.getInterface("vRP")

function tvRP.teleport(x, y, z)
end

function tvRP.getPosition()
  return 0, 0, 0
end
