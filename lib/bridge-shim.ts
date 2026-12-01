/**
 * Bridge shim injected as the FIRST <script> in every proxied Pijar HTML page.
 *
 * What it does:
 * 1. Normalises the iframe URL: the page is served from /pijar/portal/<path>,
 *    but the Pijar SPA derives the school slug from location.pathname.split("/")[1]
 *    and routes on paths like /smaspergcikinijakarta/login. Before any SPA code
 *    runs (this script is synchronous in <head>; the SPA bundle is `defer`),
 *    history.replaceState() rewrites the URL to the virtual Pijar path.
 *    A reload of that virtual path still works because middleware rewrites it
 *    back to /pijar/portal/<path> server-side.
 * 2. Rewrites fetch() and XMLHttpRequest so any *.pijarsekolah.id URL is
 *    relayed same-origin through /pijar/* or /pijar-api/* (the Pijar APIs only
 *    allow CORS from siswa.pijarsekolah.id, so the browser must never call them
 *    directly). Covers all 16 API hosts hardcoded in the bundle, plus a generic
 *    fallback for any other *.pijarsekolah.id host.
 * 3. Rewrites the login `school` field: the SPA builds it as
 *    window.location.origin + "/<tenant>", which under the proxy would be the
 *    proxy origin. Any JSON request body whose `school` starts with the proxy
 *    origin is rewritten to the canonical
 *    "https://siswa.pijarsekolah.id/smaspergcikinijakarta" before sending.
 *    The Authorization: Basic header passes through untouched.
 *    Same treatment for the activation-api tenant lookup (?url=<current URL>).
 * 4. Wraps document.cookie so cookies the SPA sets with
 *    `domain=.pijarsekolah.id` (ps_rf / ps_exprf refresh tokens) land on the
 *    proxy origin as first-party cookies instead of being silently rejected
 *    by the browser for domain mismatch.
 * 5. Intercepts pushState/replaceState/popstate and postMessages the virtual
 *    path to the parent window so the address pill stays in sync.
 * 6. Intercepts clicks on absolute Pijar links so navigation stays inside
 *    the iframe (via the virtual path) instead of leaving the app.
 *
 * Plain JS, no build step. Kept defensive: it must never break the SPA's own
 * code, so every block is wrapped in try/catch where failure is survivable.
 */
export const BRIDGE_SHIM = `(function(){
"use strict";
var PORTAL_PREFIX = "/pijar/portal";
var SCHOOL_CANONICAL = "https://siswa.pijarsekolah.id/smaspergcikinijakarta";
var LOGIN_URL_CANONICAL = SCHOOL_CANONICAL + "/login";
/* Fixed relay routes (original brief) + generic /pijar-api/<service> routes
   for every other API host hardcoded in the bundle (research §3). */
var RELAYS = {
  "siswa.pijarsekolah.id": "",
  "auth-api.pijarsekolah.id": "/pijar/auth",
  "api.pijarsekolah.id": "/pijar/api",
  "student-api.pijarsekolah.id": "/pijar/student",
  "common-api.pijarsekolah.id": "/pijar/common",
  "teacher-api.pijarsekolah.id": "/pijar-api/teacher-api",
  "task-api.pijarsekolah.id": "/pijar-api/task-api",
  "course-api.pijarsekolah.id": "/pijar-api/course-api",
  "content-api.pijarsekolah.id": "/pijar-api/content-api",
  "notice-api.pijarsekolah.id": "/pijar-api/notice-api",
  "virtual-class-api.pijarsekolah.id": "/pijar-api/virtual-class-api",
  "payment-api.pijarsekolah.id": "/pijar-api/payment-api",
  "helpguide-api.pijarsekolah.id": "/pijar-api/helpguide-api",
  "ukp-api.pijarsekolah.id": "/pijar-api/ukp-api",
  "usba-api.pijarsekolah.id": "/pijar-api/usba-api",
  "chat-api.pijarsekolah.id": "/pijar-api/chat-api",
  "activation-api.pijarsekolah.id": "/pijar-api/activation-api",
  "exam.pijarsekolah.id": "/pijar-api/exam"
};
function isPijarHost(h){ return !!h && (/\\.pijarsekolah\\.id$/.test(h) || h === "pijarsekolah.id"); }
function hostPrefix(h){ return h.replace(/\\.pijarsekolah\\.id$/, ""); }
function relayUrl(u){
  try{
    var a = new URL(u, window.location.href);
    if(!isPijarHost(a.hostname)) return null;
    var tail = a.pathname + a.search + a.hash;
    if(a.hostname === "siswa.pijarsekolah.id") return tail === "" ? "/" : tail;
    if(Object.prototype.hasOwnProperty.call(RELAYS, a.hostname)) return RELAYS[a.hostname] + tail;
    if(a.hostname === "pijarsekolah.id") return "/pijar-api/pijarsekolah.id" + tail;
    return "/pijar-api/" + hostPrefix(a.hostname) + tail;
  }catch(e){ return null; }
}
/* Rewrite a JSON request body whose "school" was built from the proxy origin. */
function rewriteSchoolBody(body){
  if(typeof body !== "string" || body.indexOf("school") === -1) return body;
  try{
    var j = JSON.parse(body);
    if(j && typeof j === "object" && typeof j.school === "string" && j.school.indexOf(window.location.origin) === 0){
      j.school = SCHOOL_CANONICAL;
      return JSON.stringify(j);
    }
  }catch(e){}
  return body;
}
/* Tenant lookup (?url=<current URL>) must also see the canonical school URL. */
function rewriteActivationParam(u){
  try{
    if(typeof u === "string" && u.indexOf("/activation/v2/portal") !== -1){
      var a = new URL(u, window.location.href);
      var v = a.searchParams.get("url");
      if(v && v.indexOf(window.location.origin) === 0){
        a.searchParams.set("url", LOGIN_URL_CANONICAL);
        if(a.origin === window.location.origin) return a.pathname + a.search + a.hash;
        return a.toString();
      }
    }
  }catch(e){}
  return u;
}
function virtualPath(){
  var p = window.location.pathname;
  if(p.indexOf(PORTAL_PREFIX) === 0){ p = p.slice(PORTAL_PREFIX.length) || "/"; }
  return p + window.location.search + window.location.hash;
}
function currentFull(){ return window.location.pathname + window.location.search + window.location.hash; }
/* 1. Normalise URL before the SPA bundle (defer) executes. */
try{
  var v = virtualPath();
  if(v !== currentFull()){ history.replaceState(history.state, "", v); }
}catch(e){}
/* 4. document.cookie: strip any domain attribute so ps_rf / ps_exprf land
   on the proxy origin as first-party cookies (see research §5). */
try{
  var cookieDesc = Object.getOwnPropertyDescriptor(Document.prototype, "cookie");
  if(cookieDesc && cookieDesc.configurable && typeof cookieDesc.set === "function"){
    (function(origSet, origGet){
      Object.defineProperty(Document.prototype, "cookie", {
        configurable: true,
        enumerable: !!cookieDesc.enumerable,
        get: origGet,
        set: function(val){
          try{
            var s = String(val).replace(/;\\s*domain\\s*=\\s*[^;]*/gi, "");
            origSet.call(this, s);
          }catch(e){
            try{ origSet.call(this, val); }catch(e2){}
          }
        }
      });
    })(cookieDesc.set, cookieDesc.get);
  }
}catch(e){}
/* 2. fetch() rewrite (+ school body + activation url param). */
try{
  var nativeFetch = window.fetch.bind(window);
  window.fetch = function(input, init){
    try{
      var urlStr = typeof input === "string" ? input : (input instanceof Request ? input.url : "");
      var relayed = relayUrl(urlStr);
      var target = relayed !== null ? relayed : urlStr;
      target = rewriteActivationParam(target);
      if(typeof input === "string"){
        if(init && typeof init.body === "string"){
          var nb = rewriteSchoolBody(init.body);
          if(nb !== init.body) init = Object.assign({}, init, { body: nb });
        }
        return nativeFetch(target, init);
      }
      if(input instanceof Request){
        var req = input;
        return req.clone().text().then(function(t){
          try{
            var nb2 = rewriteSchoolBody(t);
            if(nb2 !== t){
              return nativeFetch(new Request(target, {
                method: req.method, headers: req.headers, body: nb2,
                mode: req.mode === "navigate" ? "same-origin" : req.mode,
                credentials: req.credentials, redirect: req.redirect,
                referrer: req.referrer, cache: req.cache
              }));
            }
          }catch(e){}
          try{ return nativeFetch(new Request(target, req)); }
          catch(e2){ return nativeFetch(target); }
        }).catch(function(){
          try{ return nativeFetch(new Request(target, req)); }
          catch(e3){ return nativeFetch(target); }
        });
      }
    }catch(e){}
    return nativeFetch(input, init);
  };
}catch(e){}
/* 2b. XMLHttpRequest rewrite (the SPA uses axios -> XHR; this is the login path). */
try{
  var nativeOpen = XMLHttpRequest.prototype.open;
  var nativeSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function(method, url){
    try{
      if(typeof url === "string"){
        var r = relayUrl(url);
        if(r !== null) url = r;
        url = rewriteActivationParam(url);
      }
      this._pijarUrl = url;
      this._pijarMethod = method;
    }catch(e){}
    var args = [method, url];
    for(var i = 2; i < arguments.length; i++) args.push(arguments[i]);
    return nativeOpen.apply(this, args);
  };
  XMLHttpRequest.prototype.send = function(body){
    try{
      if(typeof body === "string"){
        var nb = rewriteSchoolBody(body);
        if(nb !== body) body = nb;
      }
    }catch(e){}
    return nativeSend.call(this, body);
  };
}catch(e){}
/* 5. History -> parent (address pill sync). */
function notify(){
  try{
    window.parent.postMessage({ type: "pijar-nav", path: window.location.pathname + window.location.search }, "*");
  }catch(e){}
}
try{
  var nativePush = history.pushState, nativeReplace = history.replaceState;
  history.pushState = function(){ var r = nativePush.apply(this, arguments); notify(); return r; };
  history.replaceState = function(){ var r = nativeReplace.apply(this, arguments); notify(); return r; };
  window.addEventListener("popstate", notify);
}catch(e){}
/* 6. Absolute Pijar links stay inside the iframe. */
try{
  document.addEventListener("click", function(e){
    try{
      var t = e.target && e.target.closest ? e.target.closest("a[href]") : null;
      if(!t) return;
      var href = t.getAttribute("href");
      if(!href) return;
      var r = relayUrl(href);
      if(r === null) return;
      var a = new URL(href, window.location.href);
      if(a.hostname === "siswa.pijarsekolah.id" || a.hostname === "pijarsekolah.id"){
        e.preventDefault();
        window.location.assign(r);
      }
    }catch(err){}
  }, true);
}catch(e){}
/* Initial sync once loaded. */
try{
  if(document.readyState === "complete") notify();
  else window.addEventListener("load", notify);
}catch(e){}
})();`;
