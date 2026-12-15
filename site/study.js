// The study works from a static snapshot. Searching and expanding a row make no requests.
(() => {
  const find = document.getElementById("find");
  const rows = document.getElementById("entries");
  const prev = document.getElementById("prev");
  const next = document.getElementById("next");
  const size = 5;
  function element(tag, text) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function addRow(a) {
    const row = element("tr");
    const name = element("th");
    name.scope = "row";
    const toggle = element("button", "@" + a.handle);
    const details = element("tr");
    details.id = "record-" + a.handle;
    details.hidden = true;
    toggle.setAttribute("aria-expanded", "false");
    toggle.setAttribute("aria-controls", details.id);
    toggle.addEventListener("click", () => {
      details.hidden = !details.hidden;
      toggle.setAttribute("aria-expanded", String(!details.hidden));
    });
    name.append(toggle);
    const checked = a.evidence.length;
    row.append(name, element("td", checked ? a.cleanPosts + "/" + checked : "–"),
      element("td", a.numbers ? a.held + "/" + a.numbers : "–"));

    const cell = element("td");
    cell.colSpan = 3;
    const excluded = a.unknown + " unverified · " + a.opinion + " excluded as opinion, forecast or history";
    cell.append(element("p", (checked ? "" : "No checked numbers. ") + excluded));
    for (const p of a.evidence) {
      const link = element("a", p.date + " · " + p.held + " of " + (p.held + p.off) + " held up ↗");
      link.href = "https://x.com/" + a.handle + "/status/" + p.key;
      link.setAttribute("aria-label", link.textContent + " · Open @" + a.handle + "’s post on X");
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      cell.append(link);
    }
    details.append(cell);
    rows.append(row, details);
  }

  function show(offset) {
    const query = find.value.trim().replace(/^@/, "").toLowerCase();
    const matches = studyAccounts.filter((a) => a.handle.toLowerCase().includes(query));
    const end = Math.min(matches.length, offset + size);
    rows.replaceChildren();
    for (const account of matches.slice(offset, end)) addRow(account);
    document.getElementById("count").textContent = matches.length
      ? (offset + 1) + "–" + end + " of " + matches.length : "No matches";
    prev.disabled = offset === 0;
    next.disabled = end === matches.length;
    prev.onclick = () => show(offset - size);
    next.onclick = () => show(end);
  }

  find.addEventListener("input", () => show(0));
  show(0);
  document.getElementById("records").hidden = false;
})();
