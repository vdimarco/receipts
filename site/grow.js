(() => {
  const { candidates, growth } = coverageData;
  const { ranked, checked, tracked, milestones, minimum, direct, goal } = growth;
  const id = key => document.getElementById(key);
  const fmt = n => n.toLocaleString("en-US");
  const target = milestones.find(m => m.target > ranked)?.target ?? ranked + 100;
  const number = document.createElement("span");
  number.id = "remaining";
  number.textContent = fmt(target - ranked);
  id("target").replaceChildren("the next ", number);
  id("ranked").textContent = fmt(ranked) + " of " + fmt(target) + " accounts ranked";
  id("progress").max = target;
  id("progress").value = ranked;
  id("summary").textContent = fmt(checked) + " distinct posts · " + fmt(tracked) + " accounts tracked";
  id("scope").textContent = "The public leaderboard ranks " + fmt(coverageData.ranked) + " accounts across " +
    fmt(coverageData.checked) + " checked post IDs. Here we count known edits once and exclude " +
    fmt(growth.aiOnly) + " posts reviewed only by AI.";
  id("method").textContent = "In this sample " + fmt(ranked - direct) +
    " ranks depend on archive posts attributed by saved handle alone. Historical price feeds have a separate board.";
  id("output").textContent = "Our longer-term goal is " + fmt(goal.checked) + " distinct checked posts and " +
    fmt(goal.ranked) + " ranked accounts. The December 16 baseline remains fixed. We count each known edit history once and keep any miss. Some posts lack edit history.";
  id("how").onclick = () => {
    id("guide").hidden = !id("guide").hidden;
    id("how").setAttribute("aria-expanded", String(!id("guide").hidden));
  };
  const rowCount = 5;
  let start = 0;
  function render() {
    const query = id("query").value.trim().toLowerCase().replace(/^@/, "");
    const audience = Number(id("audience").value);
    const matches = candidates.filter(a => a.handle.toLowerCase().includes(query) && (a.followers ?? 0) >= audience);
    const end = Math.min(matches.length, start + rowCount);
    id("list").replaceChildren();
    for (const a of matches.slice(start, end)) {
      const row = id("list").insertRow();
      const name = document.createElement("th");
      name.scope = "row";
      const profile = document.createElement("a");
      profile.href = "leaderboard.html?account=" + encodeURIComponent(a.handle);
      profile.textContent = "@" + a.handle + (a.archive ? " *" : "");
      name.append(profile);
      row.append(name);
      row.insertCell().textContent = a.followers === undefined ? "—" : fmt(a.followers);
      const ticks = document.createElement("span");
      ticks.className = "ticks";
      ticks.setAttribute("aria-hidden", "true");
      for (let n = 0; n < minimum; n++) ticks.appendChild(document.createElement("i")).className = n < a.checked ? "on" : "";
      row.insertCell().append(ticks, a.checked + "/" + minimum);
      row.insertCell().textContent = minimum - a.checked;
      const link = document.createElement("a");
      link.href = "https://x.com/search?q=" + encodeURIComponent("from:" + a.handle +
        " (BTC OR ETH OR SOL OR XRP OR BNB OR Bitcoin OR Ethereum OR Solana) -filter:retweets") + "&f=live";
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = "Search";
      link.setAttribute("aria-label", "Search for posts by @" + a.handle + " on X");
      const arrow = document.createElement("span");
      arrow.className = "out";
      arrow.textContent = " ↗";
      link.append(arrow);
      row.insertCell().append(link);
    }
    id("range").textContent = matches.length ? fmt(start + 1) + "–" + fmt(end) + " of " + fmt(matches.length) : "No matches";
    id("empty").hidden = !!matches.length;
    id("prev").disabled = start === 0;
    id("next").disabled = end >= matches.length;
  }
  id("query").oninput = id("audience").onchange = () => { start = 0; render(); };
  id("prev").onclick = () => { start -= rowCount; render(); };
  id("next").onclick = () => { start += rowCount; render(); };
  render();
})();
