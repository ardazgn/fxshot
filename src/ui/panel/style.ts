// Panel stylesheet (docs/UI.md), injected once when the panel is first opened. Everything is scoped under #fxp:
// the capture engine shares this page, so nothing here may touch body/html. Roboto comes from the build
// (`__FXP_FONTS__`: base64 @font-face rules); without it (tests) the stack falls back to system fonts.

declare const __FXP_FONTS__: string | undefined;

const FONTS = typeof __FXP_FONTS__ === 'string' ? __FXP_FONTS__ : '';

export const PANEL_CSS =
  FONTS +
  `
#fxp{--bg:#1A1B1E;--bg-2:#141517;--surface:#25262B;--surface-2:#2C2E33;--border:#373A40;--text:#C1C2C5;--text-strong:#E9ECEF;--dim:#909296;--muted:#5C5F66;
--accent:#228be6;--accent-soft:rgba(34,139,230,.15);--accent-40:rgba(34,139,230,.4);--green:#40C057;--yellow:#FAB005;--red:#FA5252;--violet:#7950F2;--teal:#12B886;
--radius:8px;position:fixed;inset:0;z-index:2147483000;display:none;align-items:center;justify-content:center;
background:radial-gradient(ellipse at center,rgba(0,0,0,.25),rgba(0,0,0,.55));color:var(--text);
font:400 13px/1.4 FxpRoboto,Roboto,"Segoe UI",system-ui,-apple-system,sans-serif;user-select:none;-webkit-font-smoothing:antialiased;color-scheme:dark}
#fxp.open{display:flex;animation:fxp-fade .16s ease-out}
#fxp.closing{animation:fxp-fade-out .12s ease-in forwards;pointer-events:none}
#fxp *,#fxp *::before,#fxp *::after{box-sizing:border-box}
#fxp button,#fxp input,#fxp textarea{font:inherit;color:inherit}
#fxp svg.ico{flex:none;display:block}
#fxp :focus{outline:none}
#fxp :focus-visible{outline:2px solid var(--accent);outline-offset:1px}
#fxp ::-webkit-scrollbar{width:6px;height:6px}
#fxp ::-webkit-scrollbar-thumb{background:var(--border);border-radius:3px}
#fxp ::-webkit-scrollbar-thumb:hover{background:var(--muted)}
#fxp ::-webkit-scrollbar-track,#fxp ::-webkit-scrollbar-corner{background:transparent}
@keyframes fxp-fade{from{opacity:0}to{opacity:1}}
@keyframes fxp-fade-out{to{opacity:0}}
@keyframes fxp-in{from{opacity:0;transform:scale(.97)}to{opacity:1;transform:none}}
@keyframes fxp-out{to{opacity:0;transform:scale(.97)}}
@keyframes fxp-shim{from{background-position:200% 0}to{background-position:-200% 0}}
@keyframes fxp-pulse{50%{opacity:.35}}
@keyframes fxp-spin{to{transform:rotate(360deg)}}
@keyframes fxp-slide{from{opacity:0;transform:translateX(24px)}to{opacity:1;transform:none}}
@keyframes fxp-bar{from{transform:scaleX(1)}to{transform:scaleX(0)}}
@keyframes fxp-page{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:none}}
@keyframes fxp-pop{from{opacity:0;transform:translateY(-4px) scale(.98)}to{opacity:1;transform:none}}

/* ---- window and sidebar ---- */
#fxp .win{position:relative;display:flex;width:min(1280px,94vw);height:min(780px,88vh);background:var(--bg);border:1px solid var(--border);border-radius:var(--radius);box-shadow:0 24px 64px rgba(0,0,0,.55);overflow:hidden;animation:fxp-in .16s cubic-bezier(.2,.8,.2,1)}
#fxp.closing .win{animation:fxp-out .12s ease-in forwards}
#fxp .side{width:220px;flex:none;background:var(--bg-2);border-right:1px solid var(--border);display:flex;flex-direction:column;padding:14px 10px 10px;gap:2px}
#fxp .win.wide .side{display:none}
#fxp .brand{display:flex;align-items:center;gap:10px;height:40px;padding:0 8px;margin-bottom:10px}
#fxp .logo{width:24px;height:24px;border-radius:6px;background:var(--accent);color:#fff;display:grid;place-items:center}
#fxp .brand b{font-size:15px;font-weight:700;color:var(--text-strong);letter-spacing:.01em}
#fxp .brand small{margin-left:auto;font-size:11px;color:var(--muted);font-variant-numeric:tabular-nums}
#fxp .nav{position:relative;display:flex;align-items:center;gap:10px;height:38px;padding:0 10px;border:0;border-radius:4px;background:none;color:var(--dim);cursor:pointer;text-align:left;font-weight:500;transition:background .12s,color .12s}
#fxp .nav:hover{background:var(--surface);color:var(--text-strong)}
#fxp .nav.on{background:var(--surface-2);color:var(--text-strong)}
#fxp .nav.on::before{content:"";position:absolute;left:0;top:9px;bottom:9px;width:3px;border-radius:0 3px 3px 0;background:var(--accent)}
#fxp .nav>span:not(.count):not(.nwarn){flex:1}
#fxp .count{display:inline-flex;align-items:center;gap:5px;min-width:22px;height:18px;padding:0 6px;border-radius:9px;background:var(--surface-2);color:var(--dim);font-size:11px;font-weight:500;font-variant-numeric:tabular-nums;justify-content:center}
#fxp .nav.on .count{background:var(--bg-2)}
#fxp .count.live{color:var(--red);background:rgba(250,82,82,.12)}
#fxp .count.live i{width:6px;height:6px;border-radius:50%;background:var(--red);animation:fxp-pulse 1.2s infinite}
#fxp .grow{flex:1}
#fxp .admin{display:flex;align-items:center;gap:10px;padding:10px;border:1px solid var(--border);border-radius:6px;background:var(--surface);margin-top:8px}
#fxp .admin .who{min-width:0;display:flex;flex-direction:column;gap:3px}
#fxp .admin .nm{display:flex;align-items:baseline;gap:6px;min-width:0}
#fxp .admin .nm b{font-weight:500;color:var(--text-strong);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#fxp .admin .nm small{font-size:11px;color:var(--dim);font-variant-numeric:tabular-nums}
#fxp .admin .chips{display:flex;flex-wrap:wrap;gap:4px}
#fxp .admin .chip{height:16px;padding:0 5px;font-size:10px}
#fxp .esc{display:flex;align-items:center;gap:8px;height:30px;margin-top:6px;padding:0 8px;border:0;border-radius:4px;background:none;color:var(--dim);cursor:pointer;font-size:12px;transition:background .12s,color .12s}
#fxp .esc:hover{background:var(--surface);color:var(--text-strong)}
#fxp .kbd{display:inline-flex;align-items:center;justify-content:center;height:20px;min-width:20px;padding:0 6px;border:1px solid var(--border);border-bottom-width:2px;border-radius:4px;background:var(--surface);color:var(--dim);font:500 10px/1 FxpRoboto,Roboto,system-ui,sans-serif;letter-spacing:.04em}

/* ---- main, pages, headers ---- */
#fxp .main{position:relative;flex:1;min-width:0;display:flex;flex-direction:column}
#fxp .page{position:relative;display:none;flex:1;min-height:0;flex-direction:column;overflow:hidden}
#fxp .page.on{display:flex;animation:fxp-page .14s ease-out}
#fxp .phead{display:flex;align-items:center;gap:12px;height:64px;flex:none;padding:0 20px;border-bottom:1px solid var(--border)}
#fxp .ptitle{flex:none;margin-right:auto}
#fxp .ptitle h1{margin:0;font-size:18px;font-weight:600;line-height:1.25;color:var(--text-strong)}
#fxp .ptitle .sub{margin:1px 0 0;font-size:12px;color:var(--dim);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#fxp .acts{display:flex;align-items:center;gap:8px;min-width:0}
#fxp .pbody{flex:1;min-height:0;overflow-y:auto;padding:16px 20px 20px}
#fxp .lab{font-size:11px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--dim)}

/* ---- controls ---- */
#fxp .field{position:relative;display:inline-flex;align-items:center;height:36px;min-width:0}
#fxp .field>svg{position:absolute;left:11px;color:var(--muted);pointer-events:none}
#fxp .field input,#fxp textarea.ta{width:100%;height:36px;padding:0 10px;border:1px solid var(--border);border-radius:4px;background:var(--surface);color:var(--text-strong);user-select:text;transition:border-color .12s,box-shadow .12s}
#fxp .field.lead input{padding-left:34px}
#fxp input::placeholder,#fxp textarea::placeholder{color:var(--muted)}
#fxp .field input:hover,#fxp textarea.ta:hover{border-color:var(--muted)}
#fxp .field input:focus,#fxp textarea.ta:focus{border-color:var(--accent);box-shadow:0 0 0 2px var(--accent-soft)}
#fxp textarea.ta{display:block;height:auto;min-height:72px;padding:8px 10px;resize:none;line-height:1.45}
#fxp .btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:34px;padding:0 14px;border:1px solid transparent;border-radius:4px;background:none;font-weight:500;white-space:nowrap;cursor:pointer;transition:background .12s,border-color .12s,color .12s,filter .12s,opacity .12s}
#fxp .btn.icon{width:34px;padding:0}
#fxp .btn.sm{height:28px;padding:0 10px;font-size:12px}
#fxp .btn.sm.icon{width:28px;padding:0}
#fxp .btn.primary{background:var(--accent);color:#fff}
#fxp .btn.primary:hover{filter:brightness(1.1)}
#fxp .btn.primary:active{filter:brightness(.94)}
#fxp .btn.default{background:var(--surface);border-color:var(--border);color:var(--text-strong)}
#fxp .btn.default:hover{background:var(--surface-2)}
#fxp .btn.default.on{background:var(--accent-soft);border-color:var(--accent-40);color:var(--accent)}
#fxp .btn.subtle{color:var(--dim)}
#fxp .btn.subtle:hover{background:var(--surface);color:var(--text-strong)}
#fxp .btn.danger{background:rgba(250,82,82,.12);color:var(--red)}
#fxp .btn.danger:hover{background:rgba(250,82,82,.2)}
#fxp .btn.soft{background:var(--accent-soft);color:var(--accent)}
#fxp .btn.soft:hover{filter:brightness(1.25)}
#fxp .btn.dis{opacity:.4;cursor:not-allowed;filter:none!important}
#fxp .btn.dis:hover{background:inherit}
#fxp .btn.default.dis:hover{background:var(--surface)}
#fxp .btn.spin svg{animation:fxp-spin .8s linear infinite}
#fxp .seg{display:inline-flex;gap:2px;height:30px;padding:2px;border-radius:4px;background:var(--surface)}
#fxp .seg.dark{background:rgba(0,0,0,.35)}
#fxp .segb{white-space:nowrap;display:inline-flex;align-items:center;justify-content:center;gap:6px;height:26px;padding:0 12px;border:0;border-radius:3px;background:none;color:var(--dim);font-size:12px;font-weight:500;cursor:pointer;transition:background .12s,color .12s}
#fxp .segb:hover{color:var(--text-strong)}
#fxp .segb.on{background:var(--surface-2);color:var(--text-strong)}
#fxp .seg.dark .segb.on{background:rgba(255,255,255,.14)}
#fxp .segb.dis{opacity:.4;cursor:not-allowed}
#fxp .dd{position:relative;display:inline-block;min-width:0}
#fxp .acts .dd{min-width:150px;flex:none}
#fxp .sel{display:flex;align-items:center;gap:8px;width:100%;height:36px;padding:0 10px;border:1px solid var(--border);border-radius:4px;background:var(--surface);color:var(--text-strong);cursor:pointer;text-align:left;transition:border-color .12s,box-shadow .12s}
#fxp .sel:hover{border-color:var(--muted)}
#fxp .dd.open .sel{border-color:var(--accent);box-shadow:0 0 0 2px var(--accent-soft)}
#fxp .sel .lab{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-transform:none;font-size:13px;font-weight:400;letter-spacing:0;color:inherit}
#fxp .sel .lab.ph{color:var(--muted)}
#fxp .sel>svg{color:var(--dim);transition:transform .12s}
#fxp .dd.open .sel>svg:last-child{transform:rotate(180deg)}
#fxp .menu{display:none;position:absolute;left:0;top:calc(100% + 4px);min-width:100%;max-height:280px;overflow-y:auto;padding:4px;border:1px solid var(--border);border-radius:6px;background:var(--surface);box-shadow:0 12px 32px rgba(0,0,0,.5);z-index:40}
#fxp .dd.open .menu{display:block;animation:fxp-pop .1s ease-out}
#fxp .dd.up .menu{top:auto;bottom:calc(100% + 4px)}
#fxp .opt{display:flex;align-items:center;gap:8px;height:32px;padding:0 10px;border-radius:4px;color:var(--text);cursor:pointer;white-space:nowrap}
#fxp .opt .lab{flex:1;text-transform:none;font-size:13px;font-weight:400;letter-spacing:0;color:inherit}
#fxp .opt .sub{font-size:11px;color:var(--dim)}
#fxp .opt.act{background:var(--surface-2);color:var(--text-strong)}
#fxp .opt.chosen{color:var(--text-strong)}
#fxp .opt svg{color:var(--accent)}
#fxp .stepper{display:inline-flex;align-items:center;gap:2px;height:36px;padding:0 3px;border:1px solid var(--border);border-radius:4px;background:var(--surface)}
#fxp .stepper:focus-within{border-color:var(--accent);box-shadow:0 0 0 2px var(--accent-soft)}
#fxp .stepper input{width:44px;height:28px;border:0;background:none;text-align:center;font-weight:500;color:var(--text-strong);font-variant-numeric:tabular-nums;user-select:text}
#fxp .stepper .unit{padding:0 8px 0 2px;color:var(--dim);font-size:12px}
#fxp .presets{display:flex;flex-wrap:wrap;gap:4px}
#fxp .pchip{height:24px;padding:0 9px;border:1px solid var(--border);border-radius:4px;background:none;color:var(--dim);font-size:12px;font-weight:500;font-variant-numeric:tabular-nums;cursor:pointer;transition:background .12s,color .12s,border-color .12s}
#fxp .pchip:hover{background:var(--surface);color:var(--text-strong)}
#fxp .pchip.on{background:var(--accent-soft);border-color:var(--accent-40);color:var(--accent)}

/* ---- chips, ping, avatar ---- */
#fxp .chip{display:inline-flex;align-items:center;gap:4px;height:20px;padding:0 6px;border-radius:4px;background:var(--surface-2);color:var(--dim);font-size:11px;font-weight:700;line-height:1;letter-spacing:.03em;text-transform:uppercase;white-space:nowrap}
#fxp .chip.blue{background:rgba(34,139,230,.18);color:#74c0fc}
#fxp .chip.violet{background:rgba(121,80,242,.22);color:#b197fc}
#fxp .chip.teal{background:rgba(18,184,134,.18);color:#38d9a9}
#fxp .chip.red{background:rgba(250,82,82,.18);color:#ff8787}
#fxp .chip.green{background:rgba(64,192,87,.18);color:#69db7c}
#fxp .chip.yellow{background:rgba(250,176,5,.18);color:#ffd43b}
#fxp .chip.idc{height:18px;padding:0 5px;font-weight:500;letter-spacing:0;text-transform:none;font-variant-numeric:tabular-nums}
#fxp .chip .dot{width:6px;height:6px;border-radius:50%;background:currentColor;animation:fxp-pulse 1.2s infinite}
#fxp .ping{display:inline-flex;align-items:center;gap:5px;height:20px;padding:0 7px;border-radius:10px;background:rgba(255,255,255,.05);color:var(--text);font-size:12px;font-weight:500;font-variant-numeric:tabular-nums;white-space:nowrap}
#fxp .ping i{width:6px;height:6px;border-radius:50%;background:var(--muted)}
#fxp .ping small{font-size:10px;color:var(--dim);margin-left:-2px}
#fxp .ping.green i{background:var(--green)}
#fxp .ping.yellow i{background:var(--yellow)}
#fxp .ping.red i{background:var(--red)}
#fxp .av{flex:none;width:var(--s);height:var(--s);border-radius:50%;display:inline-grid;place-items:center;font-size:calc(var(--s)*.4);font-weight:500;letter-spacing:.02em;line-height:1}

/* ---- skeleton, empty ---- */
#fxp .skel{border-radius:4px;background:linear-gradient(90deg,var(--surface) 0,var(--surface-2) 50%,var(--surface) 100%);background-size:200% 100%;animation:fxp-shim 1.4s linear infinite}
#fxp .empty{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;padding:64px 20px;text-align:center;color:var(--muted)}
#fxp .empty>svg{margin-bottom:6px}
#fxp .empty b{font-size:14px;font-weight:500;color:var(--text-strong)}
#fxp .empty p{margin:0 0 8px;color:var(--dim)}

/* ---- players ---- */
#fxp .pgrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:10px;align-content:start}
#fxp .pcard{display:flex;flex-direction:column;gap:10px;padding:12px;border:1px solid var(--surface-2);border-radius:6px;background:var(--surface);cursor:pointer;transition:border-color .12s,background .12s}
#fxp .pcard:hover{border-color:var(--accent-40)}
#fxp .pcard.cur{border-color:var(--accent)}
#fxp .ptop{display:flex;align-items:flex-start;gap:10px}
#fxp .pinfo{flex:1;min-width:0;display:flex;flex-direction:column;gap:4px;padding-top:1px}
#fxp .pname{font-size:14px;font-weight:500;color:var(--text-strong);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#fxp .pinfo .idc{align-self:flex-start}
#fxp .pchips{display:flex;flex-wrap:wrap;gap:6px}
#fxp .pact{display:flex;gap:6px;margin-top:auto}
#fxp .pact .btn{flex:1;height:32px;padding:0;background:var(--surface-2);color:var(--text)}
#fxp .pact .btn:hover{background:var(--border);color:var(--text-strong)}
#fxp .pact .btn.soft{background:var(--accent-soft);color:var(--accent)}
#fxp .pact .btn.soft:hover{filter:brightness(1.25);background:var(--accent-soft)}
#fxp .pact .btn.dis{opacity:.35}
#fxp .pskel{height:128px;border-radius:6px}
#fxp .dscrim{position:absolute;inset:0;z-index:15;background:rgba(0,0,0,.45);opacity:0;pointer-events:none;transition:opacity .16s}
#fxp .dscrim.on{opacity:1;pointer-events:auto}
#fxp .drawer{position:absolute;top:0;right:0;bottom:0;z-index:16;width:380px;max-width:100%;display:flex;flex-direction:column;background:var(--bg);border-left:1px solid var(--border);box-shadow:-16px 0 40px rgba(0,0,0,.4);transform:translateX(100%);visibility:hidden;transition:transform .18s ease-out,visibility 0s .18s}
#fxp .drawer.on{transform:none;visibility:visible;transition:transform .18s ease-out}
#fxp .dhead{display:flex;align-items:center;gap:12px;padding:16px;border-bottom:1px solid var(--border);flex:none}
#fxp .dhead .pinfo{padding:0}
#fxp .dhead .meta{display:flex;align-items:center;gap:8px}
#fxp .dbody{flex:1;min-height:0;overflow-y:auto}
#fxp .sec{padding:16px;border-bottom:1px solid var(--border);display:flex;flex-direction:column;gap:12px}
#fxp .sec:last-child{border-bottom:0}
#fxp .sec>.lab{margin-bottom:-2px}
#fxp .frow{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
#fxp .frow>.fl{width:56px;flex:none;color:var(--dim);font-size:12px}
#fxp .fact{display:flex;align-items:center;gap:10px}
#fxp .fact .grow{min-width:0}
#fxp .count-ta{align-self:flex-end;margin-top:-6px;font-size:11px;color:var(--muted);font-variant-numeric:tabular-nums}
#fxp .thumbs{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}
#fxp .thumb{position:relative;aspect-ratio:16/9;border:1px solid var(--border);border-radius:4px;overflow:hidden;background:var(--bg-2);cursor:pointer;padding:0;display:block;transition:border-color .12s,transform .12s}
#fxp .thumb:hover{border-color:var(--accent-40);transform:translateY(-1px)}
#fxp .thumb img{width:100%;height:100%;object-fit:cover;display:block}
#fxp .thumb .ph{position:absolute;inset:0;display:grid;place-items:center;color:var(--muted)}
#fxp .thumb .chip{position:absolute;left:4px;top:4px;height:16px;padding:0 4px;font-size:9px}
#fxp .thumb .tm{position:absolute;right:4px;bottom:3px;font-size:10px;color:#fff;text-shadow:0 1px 3px rgba(0,0,0,.8);font-variant-numeric:tabular-nums}
#fxp .tskel{aspect-ratio:16/9}
#fxp .hint{color:var(--dim);font-size:12px;margin:0}

#fxp .switch{position:relative;flex:none;width:38px;height:22px;padding:0;border:0;border-radius:11px;background:var(--border);cursor:pointer;transition:background .12s}
#fxp .switch i{position:absolute;left:3px;top:3px;width:16px;height:16px;border-radius:50%;background:#fff;transition:transform .12s}
#fxp .switch[aria-checked=true]{background:var(--accent)}
#fxp .switch[aria-checked=true] i{transform:translateX(16px)}

/* ---- settings ---- */
#fxp .win.still,#fxp .win.still .page.on{animation:none}
#fxp .sgrid{display:grid;grid-template-columns:repeat(auto-fit,minmax(400px,1fr));gap:14px;align-items:start}
#fxp .sgroup{border:1px solid var(--border);border-radius:6px;background:var(--bg-2)}
#fxp .sgroup header{display:flex;align-items:center;gap:10px;height:44px;padding:0 14px;border-bottom:1px solid var(--border);color:var(--dim)}
#fxp .sgroup header b{font-size:14px;font-weight:600;color:var(--text-strong)}
#fxp .srow{position:relative;display:flex;align-items:center;justify-content:space-between;gap:16px;min-height:50px;padding:7px 14px;flex-wrap:wrap}
#fxp .srow+.srow{border-top:1px solid var(--surface)}
#fxp .srow.edited::before{content:"";position:absolute;left:0;top:8px;bottom:8px;width:3px;border-radius:0 3px 3px 0;background:var(--accent)}
#fxp .stx{flex:1;min-width:150px;color:var(--text)}
#fxp .stx>span{display:flex;align-items:center;gap:6px}
#fxp .stx small{display:block;margin-top:1px;font-size:11.5px;line-height:1.35;color:var(--dim)}
#fxp .sback{display:inline-grid;place-items:center;width:22px;height:22px;padding:0;border:0;border-radius:4px;background:var(--accent-soft);color:var(--accent);cursor:pointer}
#fxp .sback:hover{filter:brightness(1.3)}
#fxp .srow .field.wide{flex:1 1 100%}
#fxp .srow .stepper input{width:52px}
#fxp .sgroup.off .srow:not(:nth-child(2)){opacity:.5}
#fxp .snote{display:flex;align-items:center;gap:8px;margin:14px 2px 0;color:var(--dim);font-size:12px}

/* ---- gallery ---- */
#fxp .toolbar{display:flex;align-items:center;gap:8px;flex:none;flex-wrap:wrap;padding:12px 20px;border-bottom:1px solid var(--border);background:var(--bg)}
#fxp .toolbar .field{flex:1;max-width:320px;min-width:140px}
#fxp .gscroll{flex:1;min-height:0;overflow-y:auto;padding:0 20px 20px;scroll-padding-top:44px}
#fxp .gday{position:relative}
#fxp .gdh{position:sticky;top:0;z-index:3;display:flex;align-items:center;gap:10px;padding:14px 0 8px;background:var(--bg);font-size:12px;font-weight:700;letter-spacing:.04em;color:var(--dim)}
#fxp .gdh::after{content:"";flex:1;height:1px;background:var(--border)}
#fxp .ggrid,#fxp .gskel{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:10px}
#fxp .gskel{margin-top:10px}
#fxp .gcard{position:relative;border-radius:6px;cursor:pointer;transition:transform .14s ease-out}
#fxp .gcard:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
#fxp .gcard:hover{transform:translateY(-2px)}
#fxp .gth{position:relative;aspect-ratio:16/9;border:1px solid var(--border);border-radius:6px;overflow:hidden;background:var(--bg-2);transition:border-color .14s}
#fxp .gcard:hover .gth,#fxp .gcard:focus-visible .gth{border-color:var(--accent-40)}
#fxp .gth img{width:100%;height:100%;object-fit:cover;display:block}
#fxp .gth .ph{position:absolute;inset:0;display:grid;place-items:center;color:var(--muted)}
#fxp .gth .tl{position:absolute;left:8px;top:8px;display:flex;gap:4px}
#fxp .gth .tr{position:absolute;right:8px;top:8px;display:flex;align-items:center;gap:4px}
#fxp .gth .tl .chip,#fxp .gth .tr .chip{background:rgba(20,21,23,.72);backdrop-filter:blur(4px)}
#fxp .gth .tl .chip.blue{color:#74c0fc}
#fxp .gth .tl .chip.violet{color:#b197fc}
#fxp .gth .tl .chip.teal{color:#38d9a9}
#fxp .gth .tr .chip{color:var(--text-strong);font-variant-numeric:tabular-nums;letter-spacing:0}
#fxp .gth .star{color:var(--yellow);filter:drop-shadow(0 1px 2px rgba(0,0,0,.6))}
#fxp .gth .cap{position:absolute;left:0;right:0;bottom:0;display:flex;align-items:baseline;gap:8px;padding:22px 10px 8px;background:linear-gradient(transparent,rgba(0,0,0,.78))}
#fxp .gth .cap b{flex:1;min-width:0;font-weight:500;color:#fff;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#fxp .gth .cap span{font-size:12px;color:var(--dim);font-variant-numeric:tabular-nums}
#fxp .gth .play{position:absolute;left:50%;top:50%;width:44px;height:44px;margin:-22px 0 0 -22px;border-radius:50%;background:rgba(20,21,23,.65);color:#fff;display:grid;place-items:center;opacity:0;transform:scale(.9);transition:opacity .14s,transform .14s}
#fxp .gcard:hover .play,#fxp .gcard:focus-visible .play{opacity:1;transform:none}
#fxp .gsk{aspect-ratio:16/9;border-radius:6px}
#fxp .gnote{padding:18px 0 4px;text-align:center;color:var(--muted);font-size:12px}
#fxp .gsent{height:1px}
#fxp .gwarn{display:flex;align-items:center;gap:10px;flex:none;padding:8px 20px;border-bottom:1px solid rgba(250,176,5,.25);background:rgba(250,176,5,.1);color:var(--text)}
#fxp .gwarn>svg{flex:none;color:var(--yellow)}
#fxp .gwarn>span{flex:1;min-width:0}
#fxp .gwarn b{font-weight:500;color:var(--text-strong)}
#fxp .nav .nwarn{flex:none;display:inline-flex;color:var(--yellow)}

/* ---- viewer ---- */
#fxp .viewer{position:absolute;inset:0;z-index:40;display:flex;background:rgba(10,11,13,.96);opacity:0;visibility:hidden;transition:opacity .14s,visibility 0s .14s}
#fxp .viewer.on{opacity:1;visibility:visible;transition:opacity .14s}
#fxp .vmedia{position:relative;flex:1;min-width:0;background:#000}
#fxp .vstage{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;padding:0}
#fxp .vstage img,#fxp .vstage video{max-width:100%;max-height:100%;display:block;background:#000;user-select:none}
#fxp .vstage .ph{position:absolute;inset:0;background-size:contain;background-position:center;background-repeat:no-repeat;filter:blur(2px) brightness(.6)}
#fxp .vstage .msg{position:absolute;display:flex;align-items:center;gap:8px;padding:10px 14px;border-radius:6px;background:rgba(37,38,43,.92);color:var(--text-strong)}
#fxp .vprog{position:absolute;left:0;right:0;top:0;height:2px;background:rgba(255,255,255,.08);z-index:3}
#fxp .vprog i{display:block;height:100%;width:0;background:var(--accent);transition:width .2s linear}
#fxp .vstat{position:absolute;left:50%;top:14px;transform:translateX(-50%);z-index:3;padding:4px 10px;border-radius:12px;background:rgba(20,21,23,.8);color:var(--text-strong);font-size:12px;font-variant-numeric:tabular-nums;opacity:0;transition:opacity .14s;pointer-events:none}
#fxp .vstat.on{opacity:1}
#fxp .vround{position:absolute;z-index:4;width:40px;height:40px;border:1px solid rgba(255,255,255,.1);border-radius:50%;background:rgba(20,21,23,.7);color:var(--text-strong);display:grid;place-items:center;cursor:pointer;backdrop-filter:blur(4px);transition:background .12s,opacity .12s}
#fxp .vround:hover{background:rgba(44,46,51,.95)}
#fxp .vround.dis{opacity:0;pointer-events:none}
#fxp .vround.prev{left:14px;top:50%;margin-top:-20px}
#fxp .vround.next{right:14px;top:50%;margin-top:-20px}
#fxp .vround.cls{right:14px;top:14px;width:36px;height:36px}
#fxp .vside{width:340px;flex:none;display:flex;flex-direction:column;background:var(--bg);border-left:1px solid var(--border)}
#fxp .vhead{display:flex;align-items:center;gap:10px;height:64px;flex:none;padding:0 12px 0 16px;border-bottom:1px solid var(--border)}
#fxp .vhead h2{flex:1;min-width:0;margin:0;font-size:15px;font-weight:600;color:var(--text-strong);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#fxp .vbody{flex:1;min-height:0;overflow-y:auto}
#fxp .krow{display:flex;align-items:flex-start;gap:10px;min-height:28px;padding:4px 0}
#fxp .krow>svg{margin-top:1px;color:var(--muted)}
#fxp .krow .k{width:96px;flex:none;color:var(--dim);padding-top:1px}
#fxp .krow .v{flex:1;min-width:0;text-align:right;color:var(--text-strong);word-break:break-word;user-select:text}
#fxp .krow .v small{display:block;color:var(--dim);font-size:11px}
#fxp .krow .v.who{display:flex;align-items:center;justify-content:flex-end;gap:8px}
#fxp .trow{display:flex;align-items:center;gap:8px;min-height:30px}
#fxp .trow .tn{font-weight:500;color:var(--text-strong)}
#fxp .trow .ok{color:var(--green)}
#fxp .trow .no{color:var(--red)}
#fxp .trow .er{font-size:12px;color:var(--red)}
#fxp .lnk{display:flex;align-items:center;gap:6px;margin:-2px 0 4px 24px;min-width:0}
#fxp .lnk a{flex:1;min-width:0;color:var(--accent);text-decoration:none;font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#fxp .lnk a:hover{text-decoration:underline}
#fxp .hrow{display:flex;align-items:center;gap:8px}
#fxp .mono{font:12px/1.4 Consolas,"Cascadia Mono",ui-monospace,monospace;color:var(--text-strong);user-select:text}
#fxp .vres{display:flex;align-items:flex-start;gap:8px;padding:8px 10px;border-radius:4px;font-size:12px}
#fxp .vres.ok{background:rgba(64,192,87,.12);color:#69db7c}
#fxp .vres.no{background:rgba(250,82,82,.12);color:#ff8787}
#fxp .vact{flex:none;display:flex;flex-direction:column;gap:8px;padding:12px 16px;border-top:1px solid var(--border);background:var(--bg)}
#fxp .vact .srow{display:flex;gap:8px}
#fxp .vact .srow .dd{flex:1;min-width:0}
#fxp .vact .brow{display:flex;gap:8px;flex-wrap:wrap}
#fxp .vact .brow .btn{flex:none}
#fxp .vact .brow .btn:first-child{flex:1}

/* ---- live ---- */
#fxp .lbody{position:relative;flex:1;min-height:0;display:flex;flex-direction:column;padding:16px}
@media (max-width:1240px){#fxp .btn.stopall span{display:none}#fxp .acts .dd{flex:0 1 auto;min-width:96px}}
#fxp .lgrid{flex:1;min-height:0;display:grid;gap:10px}
#fxp .lgrid.even{align-content:center;overflow:auto}
#fxp .lgrid.even .ltile{aspect-ratio:16/9}
#fxp .lempty{flex:1;display:flex;align-items:center;justify-content:center}
#fxp .lempty .empty>svg{width:64px;height:64px}
#fxp .ltile{position:relative;min-width:0;min-height:0;overflow:hidden;border:1px solid var(--border);border-radius:6px;background:var(--bg-2)}
#fxp .livestage{position:absolute;inset:0;display:flex;align-items:center;justify-content:center}
#fxp .livestage canvas,#fxp .livestage video{width:100%;height:100%;object-fit:contain;background:#000}
#fxp .lmsg{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;padding:16px;text-align:center;color:var(--dim);background:linear-gradient(90deg,var(--bg-2) 0,var(--surface) 50%,var(--bg-2) 100%);background-size:200% 100%;animation:fxp-shim 1.8s linear infinite}
#fxp .lmsg.err{animation:none;background:var(--bg-2);color:var(--text)}
#fxp .lmsg.err svg{color:var(--yellow)}
#fxp .lmsg svg.spin{animation:fxp-spin .9s linear infinite;color:var(--accent)}
#fxp .ltop{position:absolute;left:0;right:0;top:0;z-index:2;display:flex;align-items:center;gap:8px;padding:10px 10px 22px;background:linear-gradient(rgba(0,0,0,.6),transparent);pointer-events:none}
#fxp .ltop b{font-weight:500;color:#fff;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-shadow:0 1px 3px rgba(0,0,0,.6)}
#fxp .ltop .grow{flex:1}
#fxp .ltop .chip{background:rgba(20,21,23,.78)}
#fxp .rec{display:none;align-items:center;gap:6px;height:22px;padding:0 8px;border-radius:4px;background:var(--red);color:#fff;font-size:11px;font-weight:700;letter-spacing:.04em;font-variant-numeric:tabular-nums}
#fxp .rec.on{display:inline-flex}
#fxp .rec i{width:7px;height:7px;border-radius:50%;background:#fff;animation:fxp-pulse 1s infinite}
#fxp .lbar{position:absolute;left:0;right:0;bottom:0;z-index:3;display:flex;flex-direction:column;gap:8px;padding:8px 10px;background:rgba(20,21,23,.8);backdrop-filter:blur(6px);opacity:0;transform:translateY(6px);pointer-events:none;transition:opacity .14s,transform .14s}
#fxp .ltile:hover .lbar,#fxp .ltile.big .lbar,#fxp .ltile:focus-within .lbar{opacity:1;transform:none;pointer-events:auto}
#fxp .stats{display:flex;flex-wrap:wrap;align-items:center;gap:4px 14px;font-size:12px;color:var(--dim);font-variant-numeric:tabular-nums;min-height:17px}
#fxp .stats b{margin-left:5px;font-weight:500;color:var(--text-strong)}
#fxp .stats .grow{flex:1}
#fxp .lctl{display:flex;flex-wrap:wrap;align-items:center;gap:6px}
#fxp .lctl .seg{height:28px}
#fxp .lctl .segb{height:24px;padding:0 9px;font-size:11px}
#fxp .lctl .btn{width:30px;height:28px;color:var(--text-strong)}
#fxp .lctl .btn:hover{background:rgba(255,255,255,.12)}
#fxp .lctl .btn.rec-on{background:rgba(250,82,82,.22);color:#ff8787}
#fxp .lctl .btn.close:hover{background:rgba(250,82,82,.25);color:#ff8787}
#fxp .lbar{container-type:inline-size}
@container (max-width:530px){#fxp .lctl{gap:3px;flex-wrap:nowrap}#fxp .lctl .segb{padding:0 5px;font-size:10.5px}#fxp .lctl .btn{width:24px;flex:none}#fxp .lbar .stats{flex-wrap:nowrap;gap:9px;font-size:11px;white-space:nowrap;overflow:hidden}}
@container (max-width:410px){#fxp .lctl{flex-wrap:wrap}}
#fxp .ltile.strip .lctl .seg{display:none}

/* ---- toasts, dialog, tooltip ---- */
#fxp .toasts{position:absolute;right:16px;bottom:16px;z-index:70;width:320px;display:flex;flex-direction:column;gap:8px;pointer-events:none}
#fxp .viewer.on~.toasts{right:356px}
#fxp .toast{position:relative;display:flex;align-items:flex-start;gap:10px;padding:12px 12px 14px;border:1px solid var(--border);border-radius:6px;background:var(--surface);box-shadow:0 8px 24px rgba(0,0,0,.45);overflow:hidden;pointer-events:auto;animation:fxp-slide .16s ease-out;transition:opacity .14s,transform .14s}
#fxp .toast.out{opacity:0;transform:translateX(16px)}
#fxp .toast.click{cursor:pointer}
#fxp .toast.click:hover{border-color:var(--muted)}
#fxp .toast .ti{flex:none;width:26px;height:26px;border-radius:50%;display:grid;place-items:center}
#fxp .toast .tx{min-width:0;display:flex;flex-direction:column;gap:2px;padding-top:3px}
#fxp .toast .tx b{font-size:13px;font-weight:500;color:var(--text-strong);word-break:break-word}
#fxp .toast .tx span{font-size:12px;color:var(--dim);word-break:break-word}
#fxp .toast .tx em{margin-top:2px;font-style:normal;font-size:12px;font-weight:500;color:var(--accent)}
#fxp .toast .tbar{position:absolute;left:0;right:0;bottom:0;height:2px;transform-origin:left;animation:fxp-bar linear forwards}
#fxp .toast:hover .tbar{animation-play-state:paused}
#fxp .toast.info .ti{background:rgba(34,139,230,.18);color:#74c0fc}
#fxp .toast.info .tbar{background:#228be6}
#fxp .toast.ok .ti{background:rgba(64,192,87,.18);color:#69db7c}
#fxp .toast.ok .tbar{background:var(--green)}
#fxp .toast.err .ti{background:rgba(250,82,82,.18);color:#ff8787}
#fxp .toast.err .tbar{background:var(--red)}
#fxp .toast.warn .ti{background:rgba(250,176,5,.18);color:#ffd43b}
#fxp .toast.warn .tbar{background:var(--yellow)}
#fxp .modal{position:absolute;inset:0;z-index:80;display:grid;place-items:center;background:rgba(0,0,0,.5);animation:fxp-fade .12s ease-out;transition:opacity .12s}
#fxp .modal.out{opacity:0}
#fxp .dlg{width:380px;max-width:calc(100% - 32px);display:grid;grid-template-columns:auto 1fr;gap:14px 14px;padding:20px;border:1px solid var(--border);border-radius:8px;background:var(--bg);box-shadow:0 24px 64px rgba(0,0,0,.6);animation:fxp-pop .14s ease-out}
#fxp .dic{width:40px;height:40px;border-radius:50%;display:grid;place-items:center}
#fxp .dic.danger{background:rgba(250,82,82,.15);color:var(--red)}
#fxp .dic.warn{background:rgba(250,176,5,.15);color:var(--yellow)}
#fxp .dic.primary{background:var(--accent-soft);color:var(--accent)}
#fxp .dtx b{display:block;font-size:15px;font-weight:500;color:var(--text-strong);margin-bottom:4px}
#fxp .dtx p{margin:0;color:var(--dim)}
#fxp .dbtn{grid-column:1/-1;display:flex;justify-content:flex-end;gap:8px;margin-top:4px}
#fxp .dlg.clean{width:520px}
#fxp .cform{grid-column:1/-1;display:flex;flex-direction:column;gap:10px}
#fxp .crow{display:grid;grid-template-columns:96px 1fr;align-items:center;gap:12px}
#fxp .crow>span{color:var(--dim);font-size:12px}
#fxp .crow>*:last-child{justify-self:start}
#fxp .crow .field{width:220px}
#fxp .cprev{grid-column:1/-1;display:flex;flex-direction:column;justify-content:center;gap:2px;min-height:72px;padding:10px 12px;border-radius:4px;background:var(--surface);color:var(--dim);font-size:12px}
#fxp .cprev b{font-size:14px;font-weight:500;color:var(--text-strong)}
#fxp .cprev .cwarn{color:var(--yellow)}
#fxp .tip{position:fixed;z-index:100;max-width:260px;padding:5px 8px;border:1px solid var(--border);border-radius:4px;background:var(--surface-2);color:var(--text-strong);font-size:12px;line-height:1.3;box-shadow:0 4px 12px rgba(0,0,0,.4);pointer-events:none;opacity:0;transition:opacity .1s}
#fxp .tip.on{opacity:1}

@media (prefers-reduced-motion:reduce){
#fxp *:not(.tbar),#fxp *:not(.tbar)::before,#fxp *:not(.tbar)::after{animation-duration:.01ms!important;animation-iteration-count:1!important;transition-duration:.01ms!important;transition-delay:0s!important}
}
`;
