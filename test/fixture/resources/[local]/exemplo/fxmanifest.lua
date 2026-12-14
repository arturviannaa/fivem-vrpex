fx_version "cerulean"
game "gta5"
lua54 "yes"

ui_page "web/index.html"

client_scripts {
  "@vrp/lib/utils.lua",
  "client/main.lua",
}

server_scripts {
  "server/main.lua",
  "server/nao_existe.lua",
}

files {
  "web/index.html",
}
