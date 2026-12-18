(() => {
  // Open the details in place. Following a shared link should work, too.
  function revealLinkedDetails() {
    const target = document.getElementById(location.hash.slice(1));
    if (target instanceof HTMLDetailsElement) target.open = true;
  }
  revealLinkedDetails();
  window.addEventListener("hashchange", revealLinkedDetails);
  for (const claim of document.querySelectorAll("blockquote a")) {
    claim.addEventListener("click", (event) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      const target = document.getElementById(claim.hash.slice(1));
      target.open = true;
      target.querySelector("summary").focus({ preventScroll: true });
      target.scrollIntoView({ block: "nearest" });
    });
  }

  const video = document.querySelector("video");
  document.querySelector(".watch").addEventListener("click", (event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    // If playback is restricted, the link still takes the reader to the native controls.
    video.play().catch(() => video.focus());
  });

  const modes = document.querySelector(".modes");
  const choices = modes.querySelectorAll("[aria-controls]");
  const feedback = document.getElementById("feedback");
  const copy = document.getElementById("copy");
  function panel(button) {
    return document.getElementById(button.getAttribute("aria-controls"));
  }
  function choose(active) {
    feedback.textContent = "";
    for (const choice of choices) {
      choice.setAttribute("aria-pressed", String(choice === active));
      panel(choice).hidden = choice !== active;
    }
  }
  choices.forEach(choice => choice.addEventListener("click", () => choose(choice)));
  const chrome = modes.querySelector('[aria-controls="chrome"]');
  choose(chrome);
  // A second setup link after an offline replay can point to the current hash.
  for (const link of document.querySelectorAll('a[href="#install"]')) {
    link.addEventListener("click", event => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      choose(chrome);
      video.pause();
    });
  }
  window.addEventListener("hashchange", () => {
    if (location.hash === "#install") choose(chrome);
  });
  modes.hidden = false;

  copy.addEventListener("click", async () => {
    const active = modes.querySelector('[aria-pressed="true"]');
    const code = panel(active).querySelector("code");
    try {
      await navigator.clipboard.writeText(code.textContent);
      if (!panel(active).hidden) feedback.textContent = "Copied " + code.textContent;
    } catch {
      if (panel(active).hidden) return;
      const range = document.createRange();
      range.selectNodeContents(code);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      feedback.textContent = "Command selected. Use your device’s Copy action.";
    }
  });
})();
