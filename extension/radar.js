// Only the worker updates the shortlist. Opening an external link always takes a click.
(() => {
  const $ = id => document.getElementById(id);
  const defaults = { radarEnabled: false, radarWatch: false, radarPosts: [], enabled: true };
  const toggle = $("radarEnabled");
  const watchToggle = $("radarWatch");
  const pageSize = 20;
  const number = n => n.toLocaleString("en-US");
  const { minimum } = receiptsRadarSnapshot;
  const selected = new Set(), batchLimit = 25;
  const review = "https://receipts-blush.vercel.app/live.html#";
  let settings = { ...defaults }, lists = { saved: [], discovery: [], watchlist: [] }, limit = pageSize, watching = false;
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
  function seen(iso, prefix = "Found ") {
    const time = element("time", prefix + iso.slice(0, 16).replace("T", " ") + " UTC");
    time.dateTime = iso;
    return time;
  }

  // Selection stays in memory, even across list filters. The preview only
  // contains public URLs. No extension state or discovery times leave here.
  function syncSelection() {
    const boxes = $("leads").querySelectorAll(".pick");
    let available = 0, visibleSelected = 0;
    for (const input of boxes) {
      input.checked = selected.has(input.value);
      input.disabled = !input.checked && selected.size >= batchLimit;
      if (input.closest("details:not([open])")) continue;
      if (input.checked) visibleSelected++;
      else if (!input.disabled) available++;
    }
    $("selection").hidden = !boxes.length && !selected.size;
    const hidden = selected.size - visibleSelected;
    $("selected").textContent = selected.size + " / " + batchLimit + " selected" + (hidden ? " · " + hidden + " hidden" : "");
    $("pick").hidden = !available;
    $("pick").textContent = "Select " + Math.min(available, batchLimit - selected.size) + " shown";
    $("unpick").hidden = $("preview").hidden = !selected.size;
    if (selected.size) $("preview").href = review + "batch=" + encodeURIComponent([...selected].join("\n"));
    else $("preview").removeAttribute("href");
  }
  $("pick").onclick = () => {
    for (const input of $("leads").querySelectorAll(".pick")) {
      if (selected.size === batchLimit) break;
      if (!input.closest("details:not([open])")) selected.add(input.value);
    }
    syncSelection();
  };
  $("unpick").onclick = () => { selected.clear(); syncSelection(); };

  function postRow(post) {
    const row = element("div", "", "post");
    const encoded = encodeURIComponent(post.url);
    const published = ReceiptsRadar.publishedAt(post.id);
    const now = Date.now();
    const eligible = published <= now && published >= now - 364 * 86400000;
    const label = element("label");
    const input = element("input", "", "pick");
    input.type = "checkbox";
    input.value = post.url;
    input.setAttribute("aria-label", "Select post " + post.id + " by @" + post.handle);
    input.onchange = () => {
      if (input.checked && selected.size < batchLimit) selected.add(input.value);
      else selected.delete(input.value);
      syncSelection();
    };
    if (eligible) label.append(input);
    label.append(seen(new Date(published).toISOString(), "Posted "));
    label.title = "Found " + post.seenAt;
    row.append(label, link("Post …" + post.id.slice(-5) + " ↗", post.url, "Open post " + post.id),
      link("Check ↗", review + "post=" + encoded, "Review post " + post.id + " in the checker", "check"),
      eligible ? link("Contribute ↗", review + "contribute=" + encoded, "Review post " + post.id + " before contributing", "contribute")
        : element("span", published > now ? "Future date" : "Over 364 days old"));
    return row;
  }

  function accountRow({ handle, posts, seenAt, checked, archive, needed }) {
    const li = element("li", "", "lead");
    const head = element("div", "", "row");
    const profile = "https://x.com/" + handle;
    const search = "https://x.com/search?q=" + encodeURIComponent("from:" + handle +
      " (BTC OR ETH OR SOL OR XRP OR BNB OR DOGE OR $HYPE OR SUI OR $LINK OR AVAX OR Bitcoin OR Ethereum OR Solana OR Dogecoin OR Chainlink OR Avalanche) -filter:retweets") + "&f=live";
    head.append(link("@" + handle + " ↗", profile, "Open @" + handle + " on X"));
    if (posts.length || !watching) head.append(element("span", posts.length
      ? number(posts.length) + (posts.length === 1 ? " link" : " links") : "Profile only"));
    head.append(link("Find posts ↗", search, "Search crypto posts by @" + handle, "find"));
    li.append(head);
    if (watching) {
      const row = element("div", "", "progress");
      const ticks = element("div", "", "ticks");
      ticks.setAttribute("aria-hidden", "true");
      for (let n = 0; n < minimum; n++) ticks.append(element("span", "", n < checked ? "filled" : ""));
      row.append(element("span", checked + "/" + minimum + " checked"), ticks,
        element("span", needed + (needed === 1 ? " post needed" : " posts needed")));
      li.append(row);
      if (archive) li.append(element("p", "Includes " + archive + (archive === 1 ? " archive post" : " archive posts") +
        " attributed by saved handle only.", "archive"));
    } else if (!posts.length) {
      const row = element("div", "", "post");
      row.append(seen(seenAt));
      li.append(row);
    }
    if (posts.length) {
      li.append(postRow(posts[0]));
      if (posts.length > 1) {
        const more = element("details");
        more.dataset.handle = handle.toLowerCase();
        more.append(element("summary", "More posts from @" + handle));
        more.ontoggle = () => {
          if (more.open && more.childElementCount === 1) more.append(...posts.slice(1).map(postRow));
          syncSelection();
        };
        li.append(more);
      }
    }
    return li;
  }

  let groupPage = 0, period = 0;
  function planner(matches) {
    $("planner").hidden = !matches.length;
    if (!matches.length) return;
    groupPage = Math.min(groupPage, Math.floor((matches.length - 1) / 5));
    const plan = ReceiptsRadar.searchPlan(matches, groupPage, period);
    $("groupRange").textContent = "Accounts " + plan.first + "–" + plan.last + " of " + number(matches.length);
    $("dateRange").textContent = plan.since + " – " + plan.through + " UTC";
    $("prevGroup").disabled = !groupPage;
    $("nextGroup").disabled = plan.last === matches.length;
    $("older").disabled = period === 12;
    $("newer").disabled = !period;
    if ($("searchTerms").textContent !== plan.query) {
      $("searchTerms").textContent = plan.query;
      $("planner").querySelector(".copy").textContent = "Copy";
      $("copied").textContent = "";
    }
  }
  $("prevGroup").onclick = () => { groupPage--; render(); };
  $("nextGroup").onclick = () => { groupPage++; render(); };
  $("older").onclick = () => { period++; render(); };
  $("newer").onclick = () => { period--; render(); };
  function render() {
    const q = $("query").value.trim().replace(/^@/, "").toLowerCase();
    $("discover").setAttribute("aria-pressed", String(!watching));
    $("watch").setAttribute("aria-pressed", String(watching));
    $("savedFilter").hidden = !watching;
    const groups = watching ? lists.watchlist : lists.discovery;
    const savedOnly = watching && $("withLinks").checked;
    $("dateFilter").hidden = !$("newDates").checked && !groups.some(a => a.posts.length);
    $("dateNote").hidden = !$("newDates").checked;
    const matched = groups.filter(a => (!savedOnly || a.posts.length) && a.handle.toLowerCase().includes(q));
    const fresh = $("newDates").checked;
    const filtered = fresh ? ReceiptsRadar.newDates(matched, receiptsRadarSnapshot) : matched;
    if (fresh && !watching) filtered.sort((a, b) => b.posts.length - a.posts.length);
    planner(filtered);
    const shown = filtered.slice(0, limit);
    const open = new Set([...$("leads").querySelectorAll("details[open]")].map(el => el.dataset.handle));
    $("leads").replaceChildren(...shown.map(accountRow));
    for (const el of $("leads").querySelectorAll("details")) el.open = open.has(el.dataset.handle);
    syncSelection();
    $("more").hidden = shown.length >= filtered.length;
    $("matches").textContent = !groups.length && !watching
      ? "No new authors yet. Browse X Radar with scanning on or add links above."
      : !shown.length && fresh ? "No saved posts on new dates match this filter."
      : !shown.length && savedOnly && !q ? "No watchlist links saved yet. Add a post link or include watchlist posts while scanning."
      : !shown.length ? "No matching accounts."
      : "Showing " + number(shown.length) + " of " + number(filtered.length) +
        (filtered.length === 1 ? " account" : " accounts") +
        (fresh ? ". New dates across all matches · " + number(filtered.reduce((n, a) => n + a.posts.length, 0)) + "."
          : watching ? ". Closest to " + minimum + " checked posts first." : ". Most post links first.");
  }

  function selectList(next) {
    watching = next;
    limit = pageSize;
    $("query").value = "";
    $("withLinks").checked = false;
    $("newDates").checked = false;
    groupPage = period = 0;
    $("planner").open = false;
    render();
  }

  function refresh() {
    toggle.checked = settings.radarEnabled;
    watchToggle.checked = settings.radarWatch;
    watchToggle.disabled = !settings.radarEnabled;
    $("scanState").classList.toggle("active", settings.radarEnabled && settings.enabled);
    $("scanState").textContent = !settings.enabled ? "Paused. Turn on “Check posts on X” in the Receipts popup to resume."
      : !settings.radarEnabled ? "Scanning is off. Add links manually."
      : settings.radarWatch ? "Saving visible Radar results for new authors and watchlist accounts below the growth threshold."
      : "Saving visible Radar results for new authors only.";
    lists = ReceiptsRadar.lists(settings.radarPosts, receiptsRadarRoster, receiptsRadarSnapshot);
    const saved = new Set(lists.saved.map(post => post.url));
    for (const url of selected) if (!saved.has(url)) selected.delete(url);
    $("accounts").textContent = number(lists.discovery.length);
    $("capacity").textContent = number(lists.saved.length);
    $("watchCount").textContent = number(lists.watchlist.length);
    $("posts").textContent = number(lists.saved.filter(row => row.id).length);
    $("repeat").textContent = number(lists.groups.filter(g => g.posts.length >= 2).length);
    $("export").disabled = !lists.saved.length;
    $("clear").disabled = !settings.radarPosts.length;
    render();
  }

  $("discover").onclick = () => selectList(false);
  $("watch").onclick = () => selectList(true);
  $("newDates").onchange = $("withLinks").onchange = $("query").oninput = () => {
    groupPage = 0;
    limit = pageSize;
    render();
  };
  $("more").onclick = () => { limit += pageSize; render(); };
  for (const input of [toggle, watchToggle]) input.onchange = async () => {
    input.disabled = true;
    try {
      await chrome.storage.local.set({ [input.id]: input.checked });
    } catch {
      input.checked = settings[input.id];
      $("feedback").textContent = "Couldn’t save the scan setting. Try again.";
    } finally { input.disabled = input === watchToggle && !settings.radarEnabled; }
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
        if (r.added) {
          selectList(r.tracked === r.added);
          if (watching) { $("withLinks").checked = true; render(); }
          $("feedback").textContent = "Added " + number(r.added) + (r.added === 1 ? " link" : " links") +
            (watching ? " to the watchlist." : r.tracked ? ", including " + number(r.tracked) + " for the watchlist." : ".");
        } else $("feedback").textContent = "No new links. Skips duplicates, known profiles, authors at the growth threshold and invalid links.";
      } else $("feedback").textContent = r?.error || "Couldn’t add the links.";
    } catch { $("feedback").textContent = "Couldn’t add the links. Try again."; }
    finally { $("import").disabled = false; }
  };

  $("clear").onclick = async () => {
    if (!confirm("Turn off scanning and clear all saved links in both lists? Published records will stay unchanged.")) return;
    try {
      const r = await chrome.runtime.sendMessage({ type: "radar-clear" });
      if (r?.ok) selectList(false);
      $("feedback").textContent = r?.ok ? "All saved links cleared." : "Couldn’t clear the shortlist.";
    } catch { $("feedback").textContent = "Couldn’t clear the shortlist. Try again."; }
  };

  $("export").onclick = () => {
    const blob = new Blob([JSON.stringify(lists.saved, null, 2) + "\n"], { type: "application/json" });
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
