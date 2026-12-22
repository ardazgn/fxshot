fx_version 'cerulean'
game 'gta5'
name 'fxshot'
author 'Arda Özgün'
description 'Screenshots and short clips for FiveM. Drop-in replacement for screenshot-basic.'
version '0.2.0'
license 'MIT'
repository 'https://github.com/ardazgn/fxshot'

provide 'screenshot-basic'

client_script 'dist/client.js'
server_script 'dist/server.js'
ui_page 'dist/ui.html'
files { 'dist/ui.html', 'dist/embed.html' }
