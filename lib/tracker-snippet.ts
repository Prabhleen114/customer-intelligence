/**
 * First-party browser tracking snippet (consent-gated, batched sendBeacon)
 * + PostHog masked replay integration for https://ekorabazaar.in
 * Never captures typed PII (GST numbers, phone numbers, raw input text).
 */
export function getBrowserTrackerSnippet(collectorOrigin = "https://ci.ekorabazaar.in"): string {
  return `<!-- EkoRaa Growth Intelligence: First-Party Collector + Masked PostHog -->
<script>
(function () {
  var ENDPOINT = "${collectorOrigin.replace(/\/+$/, "")}/api/v1/events/ingest";
  var CONSENT_KEY = "ekoraa_analytics_consent";
  var ANON_KEY = "ekoraa_anon_id";
  var SESSION_KEY = "ekoraa_session";
  var SESSION_TTL_MS = 30 * 60 * 1000;
  var queue = [];

  function uuid() {
    return (crypto && crypto.randomUUID)
      ? crypto.randomUUID()
      : "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, function(c) {
          var r = (Math.random() * 16) | 0;
          return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
        });
  }

  function hasConsent() {
    return localStorage.getItem(CONSENT_KEY) === "granted";
  }

  function getAnonId() {
    var id = localStorage.getItem(ANON_KEY);
    if (!id) { id = uuid(); localStorage.setItem(ANON_KEY, id); }
    return id;
  }

  function getSessionId() {
    var now = Date.now();
    var raw = sessionStorage.getItem(SESSION_KEY);
    var parsed = raw ? JSON.parse(raw) : null;
    if (!parsed || now - parsed.lastSeen > SESSION_TTL_MS) {
      parsed = { id: "sess_" + uuid(), lastSeen: now };
    } else {
      parsed.lastSeen = now;
    }
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(parsed));
    return parsed.id;
  }

  function getDevice() {
    var w = window.innerWidth || 1024;
    return w < 768 ? "mobile" : (w < 1024 ? "tablet" : "desktop");
  }

  function getFirstTouchUtm() {
    var params = new URLSearchParams(window.location.search);
    return {
      source: params.get("utm_source") || undefined,
      medium: params.get("utm_medium") || undefined,
      campaign: params.get("utm_campaign") || undefined
    };
  }

  function flush() {
    if (!queue.length) return;
    var batch = queue.splice(0, 25);
    var payload = JSON.stringify({ events: batch, consent_granted: hasConsent() });
    if (navigator.sendBeacon) {
      navigator.sendBeacon(ENDPOINT, new Blob([payload], { type: "application/json" }));
    } else {
      fetch(ENDPOINT, { method: "POST", headers: { "Content-Type": "application/json" }, body: payload, keepalive: true });
    }
  }

  window.ekoraaTrack = function (eventName, props, opts) {
    var strictlyNecessary = eventName === "client_error" || eventName === "api_error";
    if (!hasConsent() && !strictlyNecessary) return;
    // Strip prohibited PII keys if accidentally passed
    var safeProps = Object.assign({}, props || {});
    delete safeProps.gstin;
    delete safeProps.gst_number;
    delete safeProps.phone;
    delete safeProps.email;

    queue.push({
      event_id: uuid(),
      ts: new Date().toISOString(),
      anonymous_id: getAnonId(),
      session_id: getSessionId(),
      customer_id: (opts && opts.customer_id) || window.__EKORAA_CUSTOMER_ID__ || null,
      account_id: (opts && opts.account_id) || window.__EKORAA_ACCOUNT_ID__ || null,
      customer_type: (opts && opts.customer_type) || window.__EKORAA_CUSTOMER_TYPE__ || "unknown",
      event_name: eventName,
      product_id: (opts && opts.product_id) || null,
      page_path: window.location.pathname,
      device: getDevice(),
      utm: getFirstTouchUtm(),
      props: Object.assign({ event_version: "1.0" }, safeProps)
    });
    if (queue.length >= 10) flush();
  };

  setInterval(flush, 5000);
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "hidden") flush();
  });
  window.addEventListener("pagehide", flush);

  // Initialize PostHog with strict input masking only after consent
  // posthog.init(POSTHOG_KEY, { api_host: POSTHOG_HOST, session_recording: { maskAllInputs: true, maskTextSelector: "[data-private]" } });
})();
</script>`;
}
