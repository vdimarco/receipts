(() => {
  "use strict";
  const $ = name => document.getElementById(name);
  const format = n => n.toLocaleString("en-US");
  const online = location.protocol !== "file:";
  const pageSize = 10;
  const index = globalThis.receiptsArchiveIndex;
  const counts = new Map(index.counts);
  const handle = () => $("handle").value.trim().replace(/^@/,"");
  const valid = () => /^@?[a-z0-9_]{1,15}$/i.test($("handle").value.trim()) &&
    !/^(?:i|home|search|explore)$/i.test(handle());
  const selected = new Set();
  let file, worker, posts = [], page = 0, pass = 0;
  function notice(text, error = false) {
    $("notice").textContent = text;
    $("notice").classList.toggle("error",error);
  }
  function gap(name) {
    const n = counts.get(name.toLowerCase()) ?? 0;
    const left = Math.max(0,index.minimum-n);
    return format(n) + " checked · " + (left ? left + " more to reach the growth threshold" : "Growth threshold reached");
  }
  $("handle").oninput = () => {
    $("gap").textContent = valid() ? gap(handle()) : "";
    notice("");
  };
  function choose(f) {
    file = undefined;
    $("posts-file").value = "";
    $("chosen").textContent = "Choose your X archive";
    $("file-detail").textContent = "the .zip from X, or drop it here";
    notice("");
    if (!f) return;
    const zip = /\.zip$/i.test(f.name);
    if (!zip && !/^tweets(?:-part[0-9]+)?\.js$/i.test(f.name)) {
      return notice("Choose the .zip file X sent you, or tweets.js from its data folder.",true);
    }
    if (!f.size) return notice("This file is empty. Download the archive from X again.",true);
    if (!zip && f.size > 256 * 1024 * 1024) return notice("Choose a post file up to 256 MiB.",true);
    file = f;
    $("chosen").textContent = file.name;
    $("file-detail").textContent = format(file.size) + " bytes · Change file";
  }
  $("choose").onclick = () => $("posts-file").click();
  $("posts-file").onchange = e => choose(e.target.files[0]);
  // Prevent dropping an untrusted JS file onto the rest of the page.
  for (const name of ["dragover","drop"]) document.addEventListener(name,e=>e.preventDefault());
  $("choose").ondragover = () => $("choose").classList.add("drag");
  $("choose").ondragleave = () => $("choose").classList.remove("drag");
  $("choose").ondrop = e => {
    $("choose").classList.remove("drag");
    if ($("choose").disabled) return;
    choose(e.dataTransfer.files[0]);
    if (e.dataTransfer.files.length !== 1) {
      choose();
      notice("Choose one file at a time: the archive .zip, or tweets.js.",true);
    }
  };
  function busy(value) {
    $("handle").disabled = $("choose").disabled = $("submit").disabled = $("posts-file").disabled = value;
    $("cancel").hidden = !value;
  }
  function cancel() {
    pass++;
    worker?.terminate();
    worker = undefined;
    busy(false);
    choose();
  }
  $("cancel").onclick = cancel;
  function controls() {
    const n = selected.size;
    $("selected").textContent = format(n) + " of " + format(posts.length) + " selected";
    $("clear").disabled = $("owner").disabled = !n;
    $("preview").disabled = $("download").disabled = !n || !$("owner").checked;
    $("preview").hidden = !online;
  }
  function changed() {
    $("owner").checked = false;
    controls();
  }
  function render() {
    $("candidates").replaceChildren();
    for (const post of posts.slice(page*pageSize, (page+1)*pageSize)) {
      const li = document.createElement("li");
      const label = document.createElement("label"), input = document.createElement("input");
      input.type = "checkbox";
      input.checked = selected.has(post.id);
      input.onchange = () => {
        if (input.checked) selected.add(post.id);
        else selected.delete(post.id);
        changed();
      };
      const body = document.createElement("span"), time = document.createElement("time");
      time.dateTime = post.postedAt;
      time.textContent = post.postedAt.slice(0,16).replace("T"," ") + " UTC";
      body.append(time,document.createTextNode(post.text));
      label.append(input,body);
      const link = document.createElement("a");
      link.textContent = "Open post ↗";
      link.setAttribute("aria-label","Open original post " + post.id + " on X");
      link.href = post.url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      li.append(label,link);
      $("candidates").append(li);
    }
    $("pages").hidden = posts.length <= pageSize;
    $("page").textContent = "Page " + (page+1) + " of " + Math.ceil(posts.length / pageSize);
    $("prev").disabled = page === 0;
    $("next").disabled = (page+1) * pageSize >= posts.length;
    controls();
  }
  function turn(step) {
    page += step;
    render();
    $("candidates").querySelector("input").focus({preventScroll:true});
    $("selection").scrollIntoView({block:"start"});
  }
  $("prev").onclick = () => turn(-1);
  $("next").onclick = () => turn(1);
  $("clear").onclick = () => { selected.clear(); changed(); render(); };
  $("owner").onchange = controls;
  function finish(id, name, result) {
    if (id !== pass) return;
    cancel();
    if (result?.error || !result?.stats) return notice(result?.message ||
      "Couldn’t read this file. Choose the .zip X sent you, or tweets.js from its data folder.",true);
    const { stats } = result;
    const summary = format(stats.total) + " posts scanned · " + format(stats.excluded) + " known · " +
      format(stats.repeated) + " repeated · " + format(stats.unsuitable) + " outside the screen";
    if (!stats.chosen) return notice("No new candidates. " + summary + ". You can still paste public links manually.");
    posts = result.posts;
    page = 0;
    selected.clear();
    $("owner").checked = false;
    $("byline").textContent = "@" + name + " · " + gap(name);
    $("total").textContent = format(posts.length) + (posts.length === 1 ? " candidate post" : " candidate posts");
    $("breakdown").textContent = summary + ". Check each original before selecting it. Keep misses as well as hits.";
    if (!online) $("handoff").textContent = "Save selected URLs only. Use the online contribution page to review and submit.";
    $("start").hidden = true;
    $("results").hidden = false;
    render();
    $("total").focus();
  }
  $("scan").onsubmit = async e => {
    e.preventDefault();
    if (!valid()) { $("handle").focus(); return notice("Enter your X handle using up to 15 letters, numbers or underscores.",true); }
    if (!file) { $("choose").focus(); return notice("Choose your X archive .zip, or tweets.js from it.",true); }
    const id = ++pass, name = handle();
    const days = new Map(index.days).get(name.toLowerCase()) || [];
    busy(true);
    notice("Screening posts locally…");
    try {
      if (online) {
        worker = new Worker("archive-worker.js");
        worker.onerror = () => finish(id,name);
        worker.onmessage = e => finish(id,name,e.data);
        worker.postMessage({file,handle:name,ids:index.ids,days});
      } else {
        // A downloaded copy also works without a server or web worker.
        const source = /\.zip$/i.test(file.name) ? await ReceiptsZip.postFiles(file)
          : new TextDecoder("utf-8",{fatal:true}).decode(await file.arrayBuffer());
        if (id === pass) finish(id,name,ReceiptsArchive.screen(source,name,Date.now(),index.ids,days));
      }
    } catch (e) {
      const own = e instanceof Error && /^(?:This |No post |A post |The post )/.test(e.message) ? e.message : undefined;
      finish(id,name,{error:true,message:own});
    }
  };
  function clearScan() {
    cancel();
    $("candidates").replaceChildren();
    $("handle").value = $("gap").textContent = $("byline").textContent = "";
    $("owner").checked = false;
    posts = [];
    selected.clear();
    $("start").hidden = false;
    $("results").hidden = true;
  }
  $("reset").onclick = () => { clearScan(); $("handle").focus(); };
  window.addEventListener("pagehide",clearScan);
  function urls() {
    if (!$("owner").checked) return [];
    return posts.filter(p => selected.has(p.id)).map(p => p.url);
  }
  $("preview").onclick = () => {
    const links = urls();
    if (!links.length || !online) return;
    // A URL fragment is handled by the existing preview in this tab. No
    // server submission occurs until the user explicitly submits each set.
    location.assign("live.html#batch=" + encodeURIComponent(links.join("\n")));
  };
  $("download").onclick = () => {
    const links = urls();
    if (!links.length) return;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([links.join("\n") + "\n"],{type:"text/plain"}));
    a.download = "receipts-public-links.txt";
    a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),1000);
  };
  $("copy-agent").onclick = async () => {
    const text = $("agent-prompt").textContent;
    try {
      await navigator.clipboard.writeText(text);
      $("copy-status").textContent = "Copied. Paste it into your agent.";
    } catch {
      // Clipboard can be blocked; select the text so it can be copied by hand.
      $("agent-read").open = true;
      getSelection().selectAllChildren($("agent-prompt"));
      $("copy-status").textContent = "Text selected. Copy it by hand.";
    }
  };
  clearScan();
})();
