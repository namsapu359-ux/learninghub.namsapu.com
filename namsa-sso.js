/* namsa-sso.js for the NAMSA-PU Learning Hub. Keep it in the same folder as index.html.
   The sign-in page is auth/callback.html.
   Automatic protection hides and checks a page. Turn it off on a page with
   <script>window.NAMSA_MANUAL=true</script> before this file (index.html does, so admins can log in). */
const NAMSA_CONFIG = {
  supabaseUrl: "https://xhiycszsojnbywfhvjiy.supabase.co",   // Learning Hub Supabase project
  anonKey: "sb_publishable_2vaJ-l0aMg3B0OE2qSux3A_9SK0WdPV",   // PUBLIC key only
  mainOrigins: ["https://namsapu.com", "https://www.namsapu.com", "https://namsapu359-ux.github.io"],
  mainUrl: "https://namsapu.com/",
  homeUrl: "../index.html"                                       // written from the auth folder
};

const NamsaSSO = (() => {
  let cfg = null, sb = null, current = null, watching = false;
  const MISMATCH = "You used a different student ID from the one you signed in with. " +
    "Please use the same student ID throughout, because it is used to identify you. " +
    "You have been signed out of the Learning Hub. Sign in again from the NAMSA-PU portal.";
  const fail = (m) => { throw new Error(m); };
  const norm = (v) => String(v || "").toUpperCase().replace(/[^A-Z0-9]/g, "");

  function init(extra) {
    if (sb && !extra) return sb;
    cfg = Object.assign({ requirePortal: true }, NAMSA_CONFIG, extra || {});
    cfg.portalOrigins = [].concat(cfg.mainOrigins || cfg.mainOrigin || [])
      .map((o) => { try { return new URL(o).origin; } catch (e) { return null; } }).filter(Boolean);
    if (!cfg.portalOrigins.length) throw new Error("mainOrigins in namsa-sso.js must list the portal address");
    cfg.mainUrl = cfg.mainUrl || cfg.portalOrigins[0] + "/";
    cfg.exchangeUrl = cfg.exchangeUrl || cfg.supabaseUrl.replace(/\/$/, "") + "/functions/v1/namsa-sso-exchange";
    sb = supabase.createClient(cfg.supabaseUrl, cfg.anonKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
    });
    return sb;
  }

  function block(msg, mismatch) {
    const hide = document.getElementById("namsa-hide"); if (hide) hide.remove();
    try {
      if (window.parent !== window && cfg) {
        window.parent.postMessage({ type: mismatch ? "namsa-identity-mismatch" : "namsa-blocked", message: msg }, "*");
      }
    } catch (e) {}
    document.body.innerHTML = "";
    const box = document.createElement("div"); box.id = "namsa-block";
    box.style.cssText = "font-family:system-ui,sans-serif;max-width:460px;margin:12vh auto;padding:26px;background:#fff;border-radius:14px;box-shadow:0 8px 24px rgba(0,0,0,.14);text-align:center;color:#0a1f2c";
    const h = document.createElement("h2"); h.textContent = mismatch ? "Different student ID" : "Identity check";
    const p = document.createElement("p"); p.textContent = msg; p.style.cssText = "line-height:1.5;margin:12px 0 18px";
    const a = document.createElement("a"); a.textContent = "Back to committees"; a.href = (cfg && cfg.mainUrl) || "/"; a.target = "_top";
    a.style.cssText = "display:inline-block;background:#047857;color:#fff;padding:10px 20px;border-radius:999px;font-weight:700;text-decoration:none";
    box.append(h, p, a); document.body.append(box);
    if (mismatch && cfg) setTimeout(() => {
      try { window.top.location.href = cfg.mainUrl; } catch (e) { location.href = cfg.mainUrl; }
    }, 4000);
  }
  async function signOutAndBlock(msg, mismatch) {
    try { if (sb) await sb.auth.signOut(); } catch (e) {}
    current = null; block(msg, mismatch);
  }

  async function projectReachable() {
    const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), 4000);
    try {
      const r = await fetch(cfg.supabaseUrl.replace(/\/$/, "") + "/auth/v1/settings", { signal: ctl.signal, headers: { apikey: cfg.anonKey } });
      return r.ok;
    } catch (e) { return false; }
    finally { clearTimeout(timer); }
  }

  function askPortal() {
    return new Promise((resolve) => {
      if (window.parent === window) return resolve(null);
      const t = setTimeout(() => { removeEventListener("message", h); resolve(null); }, 2500);
      function h(e) {
        if (!cfg.portalOrigins.includes(e.origin) || e.source !== window.parent || !e.data || e.data.type !== "namsa-identity") return;
        clearTimeout(t); removeEventListener("message", h); resolve(e.data.id || null);
      }
      addEventListener("message", h);
      window.parent.postMessage({ type: "namsa-whoami" }, "*");
    });
  }

  function startWatch() {
    if (watching) return; watching = true;
    addEventListener("message", (e) => {
      if (!cfg.portalOrigins.includes(e.origin) || e.source !== window.parent || !e.data) return;
      if (e.data.type === "namsa-logout") signOutAndBlock("You signed out of the NAMSA-PU portal, so you have been signed out here too.");
      if (e.data.type === "namsa-identity" && current && norm(e.data.id) !== norm(current.id)) signOutAndBlock(MISMATCH, true);
    });
    setInterval(async () => {
      if (!current) return;
      const id = await askPortal();
      if (id === null) signOutAndBlock("You are no longer signed in at the NAMSA-PU portal. Please sign in again from the portal.");
      else if (norm(id) !== norm(current.id)) signOutAndBlock(MISMATCH, true);
    }, 30000);
  }

  async function handleCallback(onStep) {
    const step = (m) => { try { if (onStep) onStep(m); } catch (e) {} };
    step("Checking the sign-in…");
    const u = new URL(location.href);
    const code = u.searchParams.get("code");
    history.replaceState(null, "", u.pathname);
    let fromPortal = false;
    try { fromPortal = !!document.referrer && cfg.portalOrigins.includes(new URL(document.referrer).origin); } catch (e) {}
    if (!fromPortal && location.ancestorOrigins) fromPortal = [...location.ancestorOrigins].some((o) => cfg.portalOrigins.includes(o));
    if (!fromPortal || !code) fail("Please open the Learning Hub from the NAMSA-PU portal.");
    step("Asking the Learning Hub server…");
    const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), 15000);
    let res;
    try {
      res = await fetch(cfg.exchangeUrl, { method: "POST", signal: ctl.signal,
        headers: { "Content-Type": "application/json", apikey: cfg.anonKey }, body: JSON.stringify({ code }) });
    } catch (e) {
      if (!(await projectReachable())) fail("Could not reach Supabase. Check your internet connection, and that the project is not paused.");
      fail("The function namsa-sso-exchange did not answer. Check that it is deployed and allows this website (CORS).");
    }
    finally { clearTimeout(timer); }
    const j = await res.json().catch(() => ({}));
    if (!res.ok || !j.token_hash) fail(j.error || j.message || "Sign-in failed (" + res.status + "). Open the Learning Hub again from the portal.");
    step("Creating your session…");
    let { error } = await sb.auth.verifyOtp({ token_hash: j.token_hash, type: "magiclink" });
    if (error) ({ error } = await sb.auth.verifyOtp({ token_hash: j.token_hash, type: "email" }));
    if (error) fail("Sign-in failed. Open the Learning Hub again from the portal.");
    return j.student;
  }

  async function requireStudent() {
    init();
    const { data, error } = await sb.auth.getUser();
    if (error && error.name === "AuthRetryableFetchError") {
      const msg = "Could not reach Supabase. Check your internet connection and try again."; block(msg); fail(msg);
    }
    const m = data && data.user && data.user.app_metadata;
    const ok = !error && m && m.student_id && (m.sso_valid_until || 0) * 1000 > Date.now();
    if (!ok) { const why = !m ? "A: no sign-in was saved, so auth/callback.html did not finish" : !m.student_id ? "B: this sign-in has no student ID" : "C: the sign-in has expired";
      const msg = "Please open the Learning Hub from the NAMSA-PU portal. (Reason " + why + ")"; block(msg); fail(msg); }
    const me = { id: m.student_id, label: m.student_label || m.student_id, name: (data.user.user_metadata || {}).name || "" };

    const portalId = await askPortal();
    if (portalId === null) {
      if (cfg.requirePortal) {
        const why = window.parent === window ? "D: the hub is not open inside the portal page" : "E: the portal did not say who is signed in";
        const msg = "Please open the Learning Hub from the NAMSA-PU portal. (Reason " + why + ")"; await signOutAndBlock(msg); fail(msg);
      }
    } else if (norm(portalId) !== norm(me.id)) {
      await signOutAndBlock(MISMATCH, true); fail(MISMATCH);
    }
    current = me; startWatch();
    return me;
  }

  const ID_RE = /(index|student[\s_-]*id|matric|reg(istration)?[\s_-]*(no|number)|\bsid\b)/i;
  function labelOf(el) {
    let t = (el.getAttribute("aria-label") || "") + " " + (el.placeholder || "");
    if (el.id) { const l = document.querySelector('label[for="' + CSS.escape(el.id) + '"]'); if (l) t += " " + l.textContent; }
    const p = el.closest && el.closest("label"); if (p) t += " " + p.textContent;
    return t;
  }
  function isIdField(el) {
    if (!el || !el.tagName || !/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return false;
    const type = (el.type || "").toLowerCase();
    if (["hidden", "password", "submit", "button", "checkbox", "radio", "file", "email"].includes(type)) return false;
    return ID_RE.test(el.name || "") || ID_RE.test(el.id || "") || ID_RE.test(labelOf(el));
  }
  function prepare(el) {
    if (el.dataset.namsaGuard) return; el.dataset.namsaGuard = "1";
    if (el.hasAttribute("data-namsa-nofill")) return;
    if (!el.value && current) { el.value = current.label; el.dispatchEvent(new Event("input", { bubbles: true })); }
    const check = () => { const v = norm(el.value); if (v && current && v !== norm(current.id)) signOutAndBlock(MISMATCH, true); };
    el.addEventListener("change", check); el.addEventListener("blur", check);
  }
  function guardForms() {
    if (!current) return;
    const scan = (root) => {
      if (isIdField(root)) prepare(root);
      if (root.querySelectorAll) root.querySelectorAll("input,textarea,select").forEach((el) => { if (isIdField(el)) prepare(el); });
    };
    scan(document.body);
    new MutationObserver((ms) => ms.forEach((m) => m.addedNodes.forEach((n) => { if (n.nodeType === 1) scan(n); })))
      .observe(document.body, { childList: true, subtree: true });
    document.addEventListener("submit", (e) => {
      const bad = [...e.target.querySelectorAll("input,textarea,select")]
        .some((el) => isIdField(el) && norm(el.value) && norm(el.value) !== norm(current.id));
      if (bad) { e.preventDefault(); e.stopImmediatePropagation(); signOutAndBlock(MISMATCH, true); }
    }, true);
  }

  function identityError(error) {
    if (error && /ID_MISMATCH/.test(error.message || "")) { signOutAndBlock(MISMATCH, true); return true; }
    return false;
  }
  function assertSameId(typed) {
    if (!current || norm(typed) !== norm(current.id)) { signOutAndBlock(MISMATCH, true); fail(MISMATCH); }
    return true;
  }

  const client = () => sb;
  const signOut = () => sb.auth.signOut();
  const mainUrl = () => cfg.mainUrl;
  const homeUrl = () => new URL(cfg.homeUrl || "../index.html", location.href).href;
  const showBlock = (m) => block(m || "Please open the Learning Hub from the NAMSA-PU portal.");
  return { init, handleCallback, requireStudent, guardForms, identityError, assertSameId, client, signOut, mainUrl, homeUrl, showBlock };
})();
window.NamsaSSO = NamsaSSO;

(function () {
  if (window.NAMSA_MANUAL) return;
  if (/\/auth\/callback(\.html)?\/?$/i.test(location.pathname)) return;
  const hide = document.createElement("style");
  hide.id = "namsa-hide"; hide.textContent = "html{visibility:hidden!important}";
  document.documentElement.appendChild(hide);
  const reveal = () => { const h = document.getElementById("namsa-hide"); if (h) h.remove(); };
  const watchdog = setTimeout(() => {
    if (document.getElementById("namsa-hide")) NamsaSSO.showBlock("We could not verify your identity. Please open the Learning Hub again from the NAMSA-PU portal.");
  }, 12000);
  const domReady = new Promise((r) => document.readyState === "loading" ? document.addEventListener("DOMContentLoaded", r) : r());
  const loadLibrary = () => new Promise((res, rej) => {
    if (typeof supabase !== "undefined") return res();
    const s = document.createElement("script");
    s.src = "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.117.2/dist/umd/supabase.js";
    s.onload = res; s.onerror = () => rej(new Error("Could not load the sign-in library. Check your internet connection."));
    document.head.appendChild(s);
  });
  (async () => {
    try {
      await loadLibrary(); await domReady;
      NamsaSSO.init();
      const me = await NamsaSSO.requireStudent();
      NamsaSSO.guardForms();
      window.NAMSA_STUDENT = me;
      clearTimeout(watchdog); reveal();
      document.dispatchEvent(new CustomEvent("namsa-ready", { detail: me }));
    } catch (e) {
      clearTimeout(watchdog);
      if (!document.getElementById("namsa-block")) NamsaSSO.showBlock(e && e.message);
      reveal();
    }
  })();
})();
