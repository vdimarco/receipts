// The packaged site and local service can use the same UI as the hosted page.
window.RECEIPTS_API = location.hostname.endsWith(".vercel.app") ? "https://receipts-audit-production.up.railway.app" : "";
