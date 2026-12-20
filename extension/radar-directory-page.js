(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const standalone = location.protocol === "file:";
  const known = new Set(receiptsRadarRoster.map(h => h.toLowerCase()));
  const counts = n => n.toLocaleString("en-US");
  const search = () => ReceiptsRadar.searchPlan(collections[$("collection").value],
    Number($("group").value), Number($("period").value), loadedAt);
  let collections, loadedAt;
  $("privacy").textContent = "Only this tab holds your plan. Nothing is uploaded or added to saved links. " +
    (standalone ? "This local file can’t see Chrome’s saved links." : "Saved accounts are excluded when you choose the file.");

  function clear() {
    collections = undefined;
    $("file").value = "";
    $("plan").hidden = $("unload").hidden = $("skipped").hidden = true;
    $("choose").classList.add("primary");
    for (const id of ["collection", "group", "period", "accounts", "query", "range", "skipped", "copied", "status"]) {
      $(id).replaceChildren();
    }
    $("instructions").hidden = false;
  }

  function link(type, text, url, title) {
    const a = document.createElement("a");
    a.className = type;
    a.href = url;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    a.textContent = text;
    a.title = title;
    return a;
  }

  function render() {
    const rows = collections[$("collection").value];
    const { first, last, query } = search();
    $("range").textContent = first + "–" + last + " of " + counts(rows.length);
    $("prev").disabled = first === 1;
    $("next").disabled = last === rows.length;
    $("query").textContent = query;
    $("copied").textContent = "";
    $("accounts").replaceChildren();
    for (const r of rows.slice(first - 1, last)) {
      const li = document.createElement("li");
      const name = document.createElement("strong");
      name.textContent = "@" + r.handle;
      const info = document.createElement("span");
      info.textContent = counts(r.followers) + " followers · " + r.measured.slice(0, 10) + " UTC";
      info.title = "Observed " + r.measured + " · Latest post " + r.lastPost;
      const preview = link("preview", "Preview posts ↗",
        "https://receipts-blush.vercel.app/live.html#batch&account=" + encodeURIComponent(r.handle),
        "Paste posts for @" + r.handle);
      preview.setAttribute("aria-label", preview.title);
      li.append(name, preview, info, link("credit", "Data: TopKOLs", r.profile, r.credit));
      $("accounts").append(li);
    }
  }

  function groupOptions() {
    const n = Math.ceil(collections[$("collection").value].length / 5);
    $("group").replaceChildren();
    for (let i = 0; i < n; i++) $("group").add(new Option((i + 1) + " of " + n, i));
    render();
  }

  async function load(file) {
    if (!file) return;
    clear();
    $("choose").disabled = true;
    try {
      if (file.size > 2 * 1024 * 1024) throw new Error();
      const raw = await file.text();
      loadedAt = Date.now();
      const { rows, stats } = ReceiptsDirectory.read(raw, loadedAt);
      // Freeze exclusions and dates for the whole session. A newly saved post
      // must not move other handles between groups while a search is underway.
      const saved = standalone ? [] : (await chrome.storage.local.get({ radarPosts: [] })).radarPosts;
      const { groups } = ReceiptsRadar.lists(saved, receiptsRadarRoster, receiptsRadarSnapshot);
      const local = new Set(groups.map(a => a.handle.toLowerCase()));
      const skipped = { tracked: 0, saved: 0, stale: stats.stale, invalid: stats.invalid,
        duplicate: stats.duplicate, conflicting: stats.conflict };
      collections = { priority: [], explore: [] };
      for (const r of rows) {
        const key = r.handle.toLowerCase();
        if (known.has(key)) skipped.tracked++;
        else if (local.has(key)) skipped.saved++;
        else collections[r.collection].push(r);
      }
      const n = collections.priority.length + collections.explore.length;
      $("status").textContent = counts(n) + (n === 1 ? " lead" : " leads") + " from " + counts(stats.total) + " rows";
      $("skipped").hidden = n === stats.total;
      $("skipped").textContent = "Skipped " + Object.entries(skipped).filter(([, num]) => num)
        .map(([why, num]) => counts(num) + " " + why).join(" · ");
      if (!n) return;
      for (const [key, label] of [["priority", "Priority"], ["explore", "Explore"]]) {
        if (collections[key].length) $("collection").add(new Option(label + " (" + counts(collections[key].length) + ")", key));
      }
      for (let i = 0; i < 13; i++) {
        const interval = ReceiptsRadar.searchPlan([], 0, i, loadedAt);
        $("period").add(new Option(interval.since + " – " + interval.through, i));
      }
      groupOptions();
      $("instructions").hidden = true;
      $("plan").hidden = $("unload").hidden = false;
      $("choose").classList.remove("primary");
    } catch {
      clear();
      $("status").textContent = "Couldn’t open the plan. Check the CSV format, size and access to local storage.";
    } finally {
      $("choose").disabled = false;
    }
  }

  $("file").onchange = e => load(e.target.files[0]);
  $("choose").onclick = () => $("file").click();
  $("unload").onclick = () => { clear(); $("choose").focus(); };
  $("group").onchange = $("period").onchange = render;
  $("collection").onchange = groupOptions;
  $("prev").onclick = () => { $("group").selectedIndex--; render(); };
  $("next").onclick = () => { $("group").selectedIndex++; render(); };
  $("copy").onclick = async () => {
    const query = $("query").textContent;
    try {
      await navigator.clipboard.writeText(query);
      if (query === $("query").textContent) $("copied").textContent = "Copied";
    } catch {
      if (query === $("query").textContent) $("copied").textContent = "Select the query above and copy it manually.";
    }
  };
})();
