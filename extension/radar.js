// Only the worker updates the shortlist. Opening an external link always takes a click.
(() => {
  const $ = id => document.getElementById(id);
  const defaults = { radarEnabled: false, radarPosts: [], enabled: true };
  const toggle = $("radarEnabled");
  const pageSize = 20;
  const number = n => n.toLocaleString("en-US");
  let settings = { ...defaults }, groups = [], limit = pageSize;
  const element = (tag, text, cls) => {
    const el = document.createElement(tag);
    if (text) el.textContent = text;
    if (cls) el.className = cls;
    return el;
  };
  function link(text, href, label, cls) {
    const a = element("a", text, cls);
    a.href = href;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    a.setAttribute("aria-label", label);
    return a;
  }
  function seen(iso) {
    const time = element("time", "Found " + iso.slice(0, 16).replace("T", " ") + " UTC");
    time.dateTime = iso;
    return time;
  }

  function postRow(post) {
    const row = element("div", "", "post");
    row.append(seen(post.seenAt), link("Post ↗", post.url, "Open post " + post.id),
      link("Check ↗", "https://receipts-blush.vercel.app/live.html#post=" + encodeURIComponent(post.url),
        "Review post " + post.id + " in the checker", "check"));
    return row;
  }

  function accountRow({ handle, posts, seenAt }) {
    const li = element("li", "", "lead");
    const head = element("div", "", "row");
    const profile = "https://x.com/" + handle;
    head.append(link("@" + handle + " ↗", profile, "Open @" + handle + " on X"),
      element("span", posts.length ? number(posts.length) + (posts.length === 1 ? " post" : " posts") : "Profile only"));
    li.append(head);
    if (!posts.length) {
      const row = element("div", "", "post");
      const search = "https://x.com/search?q=" + encodeURIComponent("from:" + handle + " (BTC OR ETH OR SOL)") + "&f=live";
      row.append(seen(seenAt), link("Search posts ↗", search, "Search crypto posts by @" + handle));
      li.append(row);
    } else {
      li.append(postRow(posts[0]));
      if (posts.length > 1) {
        const more = element("details");
        more.dataset.handle = handle.toLowerCase();
        more.append(element("summary", "More posts from @" + handle));
        more.ontoggle = () => {
          if (more.open && more.childElementCount === 1) more.append(...posts.slice(1).map(postRow));
        };
        li.append(more);
      }
    }
    return li;
  }

  function render() {
    const q = $("query").value.trim().replace(/^@/, "").toLowerCase();
    const filtered = groups.filter(a => a.handle.toLowerCase().includes(q));
    const shown = filtered.slice(0, limit);
    const open = new Set([...$("leads").querySelectorAll("details[open]")].map(el => el.dataset.handle));
    $("leads").replaceChildren(...shown.map(accountRow));
    for (const el of $("leads").querySelectorAll("details")) el.open = open.has(el.dataset.handle);
    $("more").hidden = shown.length >= filtered.length;
    $("matches").textContent = !groups.length
      ? "No leads yet. Scan results in X Radar or add public links below."
      : !shown.length ? "No matching accounts."
      : "Showing " + number(shown.length) + " of " + number(filtered.length) +
        (filtered.length === 1 ? " account" : " accounts") + ". Most post links first.";
  }

  function refresh() {
    toggle.checked = settings.radarEnabled;
    $("scanState").classList.toggle("active", settings.radarEnabled && settings.enabled);
    $("scanState").textContent = !settings.enabled ? "Paused. Turn on “Check posts on X” in the Receipts popup to resume."
      : !settings.radarEnabled ? "Scanning is off. Turn it on to save new handles as you browse X Radar."
      : "Scanning visible crypto results in X Radar. Open a result in Radar to look for its post link.";
    groups = ReceiptsRadar.group(settings.radarPosts);
    $("accounts").textContent = number(groups.length);
    $("posts").textContent = number(groups.reduce((sum, g) => sum + g.posts.length, 0));
    $("repeat").textContent = number(groups.filter(g => g.posts.length >= 2).length);
    $("export").disabled = $("clear").disabled = !groups.length;
    render();
  }

  $("query").oninput = () => { limit = pageSize; render(); };
  $("more").onclick = () => { limit += pageSize; render(); };
  toggle.onchange = async () => {
    toggle.disabled = true;
    try {
      await chrome.storage.local.set({ radarEnabled: toggle.checked });
    } catch {
      toggle.checked = settings.radarEnabled;
      $("feedback").textContent = "Couldn’t save the scan setting. Try again.";
    } finally { toggle.disabled = false; }
  };

  $("importForm").onsubmit = async event => {
    event.preventDefault();
    const urls = $("urls").value.trim().split(/\s+/);
    const pattern = /^https:\/\/(?:(?:mobile|www)\.)?(?:x|twitter)\.com\/\w{1,15}(?:\/status\/[1-9]\d{14,19})?\/?(?:[?#][^\s]*)?$/;
    if (!urls.every(url => pattern.test(url))) {
      $("feedback").textContent = "Use public X profile or post links with a handle. Remove any other text.";
      return;
    }
    $("import").disabled = true;
    try {
      const r = await chrome.runtime.sendMessage({ type: "radar-import", urls });
      if (r?.ok) {
        $("urls").value = "";
        $("feedback").textContent = r.added ? "Added " + number(r.added) + (r.added === 1 ? " link." : " links.")
          : "No new links. Known handles, duplicates and invalid links are skipped.";
      } else $("feedback").textContent = r?.error || "Couldn’t add the links.";
    } catch { $("feedback").textContent = "Couldn’t add the links. Try again."; }
    finally { $("import").disabled = false; }
  };

  $("clear").onclick = async () => {
    if (!confirm("Turn off scanning and clear all Radar leads from this browser? This also clears any hidden by your filter.")) return;
    try {
      const r = await chrome.runtime.sendMessage({ type: "radar-clear" });
      $("feedback").textContent = r?.ok ? "Radar leads cleared." : "Couldn’t clear the shortlist.";
    } catch { $("feedback").textContent = "Couldn’t clear the shortlist. Try again."; }
  };

  $("export").onclick = () => {
    const rows = groups.flatMap(g => g.posts.length ? g.posts : [{
      handle: g.handle, url: "https://x.com/" + g.handle, id: null, seenAt: g.seenAt,
    }]);
    const blob = new Blob([JSON.stringify(rows, null, 2) + "\n"], { type: "application/json" });
    const anchor = document.createElement("a");
    anchor.download = "receipts-radar.json";
    anchor.href = URL.createObjectURL(blob);
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(anchor.href), 5000);
  };

  for (const button of document.querySelectorAll(".copy")) {
    button.onclick = async () => {
      const code = button.closest(".example").querySelector("code");
      try {
        await navigator.clipboard.writeText(code.textContent);
        $("copied").textContent = "Query copied.";
        button.textContent = "Copied";
      } catch {
        window.getSelection().selectAllChildren(code);
        $("copied").textContent = "Query selected. Use Copy on your device.";
        button.textContent = "Selected";
      }
      setTimeout(() => { button.textContent = "Copy"; }, 1800);
    };
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    const keys = Object.keys(defaults).filter(key => changes[key]);
    if (!keys.length) return;
    for (const key of keys) settings[key] = changes[key].newValue ?? defaults[key];
    refresh();
  });
  chrome.storage.local.get(defaults).then(initial => {
    settings = initial;
    refresh();
    toggle.disabled = false;
  }).catch(() => { $("scanState").textContent = "Couldn’t open the shortlist. Reload this page."; });
})();
