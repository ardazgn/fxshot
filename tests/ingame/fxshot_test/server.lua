-- /fxtest: calls every fxshot server export on yourself and prints what passed (chat and server console).
-- Takes about 25 seconds. You need fxshot.panel and fxshot.live. It leaves one test photo and one test clip on disk.
local fx = exports.fxshot
local running = false
local events = {} -- fxshot events seen since the test started

for _, name in ipairs({ 'watchStarted', 'watchStopped', 'captured' }) do
    AddEventHandler('fxshot:' .. name, function(info)
        if running then events[#events + 1] = { name = name, info = info } end
    end)
end

--- Waits until `check()` is truthy; returns its value, or nil after `seconds`.
local function waitFor(seconds, check)
    local ends = GetGameTimer() + seconds * 1000
    repeat
        local v = check()
        if v then return v end
        Wait(100)
    until GetGameTimer() > ends
    return nil
end

--- Calls `start(cb)` and waits for the callback: true, args... or false after `seconds`.
local function call(seconds, start)
    local got
    start(function(...) got = got or table.pack(...) end)
    if not waitFor(seconds, function() return got end) then return false end
    return true, table.unpack(got, 1, got.n)
end

local function event(name, check)
    for _, e in ipairs(events) do
        if e.name == name and check(e.info) then return e.info end
    end
end

local function run(src)
    local passed, failed = 0, 0
    local function say(text, color)
        print('[fxtest] ' .. text)
        TriggerClientEvent('chat:addMessage', src, { color = color or { 200, 200, 200 }, args = { 'fxtest', text } })
    end
    --- One check. `fn` returns ok, and a detail to show.
    local function check(name, fn)
        local fine, ok, detail = pcall(fn)
        if not fine then ok, detail = false, ok end
        if ok then passed = passed + 1 else failed = failed + 1 end
        say(('%s %s%s'):format(ok and 'OK  ' or 'HATA', name, detail ~= nil and (' (' .. tostring(detail) .. ')') or ''),
            ok and { 90, 200, 120 } or { 230, 80, 80 })
        return ok
    end

    say('Başladı, yaklaşık 25 saniye sürer. Oyunda kal.')

    -- photo and verify
    local shotId
    check('requestScreenshot', function()
        local answered, err, r = call(30, function(cb) fx:requestScreenshot(src, { reason = 'fxtest' }, cb) end)
        if not answered then return false, 'cevap gelmedi' end
        shotId = r and r.id
        return err == nil and shotId ~= nil, err or ('%dx%d'):format(r.width or 0, r.height or 0)
    end)
    check('verify', function()
        local answered, r = call(10, function(cb) fx:verify(shotId or 'yok', cb) end)
        return answered and r.ok, answered and r.reason or 'cevap gelmedi'
    end)

    -- clip: start, refuse a second one, stop after 5 seconds
    local clip, clipDone
    check('startClip', function()
        clip = fx:startClip(src, { duration = 30, reason = 'fxtest' }, function(err, r) clipDone = clipDone or { err = err, r = r } end)
        return type(clip) == 'string', clip or (clipDone and clipDone.err)
    end)
    check('startClip (ikincisi reddedilir)', function()
        local err
        local second = fx:startClip(src, {}, function(e) err = e end)
        waitFor(2, function() return err end)
        return second == nil and err == 'busy', err
    end)
    Wait(5000)
    check('stopClip', function()
        if not clip then return false, 'klip başlamadı' end
        if not fx:stopClip(clip) then return false, 'durdurulamadı' end
        if not waitFor(60, function() return clipDone end) then return false, 'klip gelmedi' end
        if clipDone.err then return false, clipDone.err end
        local s = (clipDone.r.durationMs or 0) / 1000
        return clipDone.r.id == clip and s > 1 and s < 15, ('%.1f sn, %.1f MB'):format(s, clipDone.r.bytes / 1048576)
    end)
    check('fxshot:captured olayı', function()
        return waitFor(3, function() return event('captured', function(i) return i.id == clip end) end) ~= nil
    end)
    check('stopClip (klip yokken false)', function() return fx:stopClip(src) == false end)

    -- saved captures
    check('getCaptures', function()
        local answered, err, page = call(10, function(cb) fx:getCaptures({ player = src, kind = 'video', limit = 1 }, cb) end)
        if not answered then return false, 'cevap gelmedi' end
        local c = page and page.items[1]
        return err == nil and c ~= nil and c.id == clip and c.path ~= nil, err or (c and c.id) or 'kayıt yok'
    end)
    check('getCaptures (yanlış filtre)', function()
        local answered, err = call(10, function(cb) fx:getCaptures({ kind = 'gif' }, cb) end)
        return answered and err == 'bad_request', err
    end)
    check('flagCapture', function()
        if not clip then return false, 'klip yok' end
        local _, err, c = call(10, function(cb) fx:flagCapture(clip, true, cb) end)
        if err or not c or c.flagged ~= true then return false, err or 'işaretlenmedi' end
        local _, err2, c2 = call(10, function(cb) fx:flagCapture(clip, false, cb) end)
        return err2 == nil and c2 ~= nil and c2.flagged == false, err2
    end)

    -- watching yourself
    check('isBeingWatched (önce false)', function() return fx:isBeingWatched(src) == false end)
    check('watchPlayer', function()
        if not fx:watchPlayer(src, src) then return false, 'panel açılmadı, sunucu konsoluna bak' end
        return waitFor(10, function() return event('watchStarted', function(i) return i.player == src and i.watcher == src end) end) ~= nil
    end)
    check('isBeingWatched', function() return fx:isBeingWatched(src) == true end)
    say('Panelde kendi görüntünü görmelisin...')
    Wait(6000)
    check('stopWatching', function()
        if not fx:stopWatching(src, src) then return false, 'izleme yoktu' end
        local e = waitFor(5, function() return event('watchStopped', function(i) return i.player == src and i.watcher == src end) end)
        return e ~= nil and e.reason == 'closed' and fx:isBeingWatched(src) == false, e and (e.reason .. ', ' .. e.seconds .. ' sn')
    end)

    -- the panel, last: it stays open on the gallery
    check('openPanel (yanlış sekme)', function() return fx:openPanel(src, { tab = 'yok' }) == false end)
    check('openPanel', function() return fx:openPanel(src, { tab = 'gallery', player = src }) == true end)

    say(('Bitti: %d geçti, %d hata. Panelde Galeri açık olmalı, ESC ile kapat.'):format(passed, failed),
        failed == 0 and { 90, 200, 120 } or { 230, 80, 80 })
end

RegisterCommand('fxtest', function(src)
    if src <= 0 then return print('[fxtest] Bu komutu oyunda yaz.') end
    if not (IsPlayerAceAllowed(src, 'fxshot.panel') and IsPlayerAceAllowed(src, 'fxshot.live')) then
        return TriggerClientEvent('chat:addMessage', src, { args = { 'fxtest', 'fxshot.panel ve fxshot.live izinleri gerekli.' } })
    end
    if running then return end
    running, events = true, {}
    CreateThread(function()
        local ok, err = pcall(run, src)
        if not ok then print('[fxtest] test yarıda kaldı: ' .. tostring(err)) end
        running = false
    end)
end, false)
