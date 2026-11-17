(() => {
  const $ = (id) => document.getElementById(id);
  const KEY = "adminKey";
  let pollTimer = null;

  const getKey = () => sessionStorage.getItem(KEY) || "";

  function show(loggedIn) {
    $("login").hidden = loggedIn;
    $("app").hidden = !loggedIn;
    $("logout").hidden = !loggedIn;
  }

  function note(id, text, kind) {
    const el = $(id);
    el.textContent = text || "";
    el.className = "note" + (kind ? " " + kind : "");
  }

  function logout(message) {
    sessionStorage.removeItem(KEY);
    clearTimeout(pollTimer);
    $("key").value = "";
    note("login-msg", message || "", "error");
    show(false);
  }

  async function api(path, options = {}) {
    const res = await fetch(path, {
      ...options,
      headers: { ...(options.headers || {}), Authorization: "Bearer " + getKey() },
    });
    let data = null;
    try { data = await res.json(); } catch { /* not JSON */ }
    if (res.status === 401) {
      logout("Wrong or expired key.");
      throw new Error("Unauthorized");
    }
    if (!res.ok) throw new Error((data && data.error) || "Request failed (" + res.status + ")");
    return data;
  }

  function renderStatus(s) {
    const rows = [
      ["Ready", s.ready ? "Yes" : "No"],
      ["Indexing", s.indexing ? "In progress…" : "Idle"],
      ["Chunks", String(s.chunks)],
      ["Files indexed", String(s.files_indexed)],
      ["Last indexed", s.last_indexed ? new Date(s.last_indexed).toLocaleString() : "Never"],
      ["Last error", s.last_error || "None"],
      ["Embedding model", s.models.embed],
      ["Claude model", s.models.chat],
      ["Spent today", "$" + s.spent_today_usd],
    ];
    const dl = $("status");
    dl.replaceChildren();
    for (const [label, value] of rows) {
      const dt = document.createElement("dt");
      dt.textContent = label;
      const dd = document.createElement("dd");
      dd.textContent = value;
      dl.append(dt, dd);
    }
  }

  async function loadFiles() {
    const { files } = await api("/files");
    const ul = $("files-list");
    ul.replaceChildren();
    if (!files.length) {
      const li = document.createElement("li");
      li.textContent = "No files yet.";
      ul.appendChild(li);
      return;
    }
    for (const f of files) {
      const li = document.createElement("li");
      li.textContent = f;
      ul.appendChild(li);
    }
  }

  // Load status; while indexing, keep polling until it finishes.
  async function refresh() {
    clearTimeout(pollTimer);
    const s = await api("/status");
    renderStatus(s);
    if (s.indexing) pollTimer = setTimeout(() => refresh().catch(() => {}), 3000);
    else await loadFiles();
  }

  $("login-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    sessionStorage.setItem(KEY, $("key").value.trim());
    note("login-msg", "");
    try {
      await refresh();
      show(true);
    } catch (err) {
      if (err.message !== "Unauthorized") {
        sessionStorage.removeItem(KEY);
        note("login-msg", err.message, "error");
      }
    }
  });

  $("logout").addEventListener("click", () => logout(""));
  $("refresh").addEventListener("click", () => refresh().catch((e) => note("index-msg", e.message, "error")));

  $("upload-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const files = $("files").files;
    if (!files.length) return note("upload-msg", "Choose at least one file.", "error");
    if (files.length > 5) return note("upload-msg", "Maximum 5 files at a time.", "error");

    const fd = new FormData();
    for (const f of files) fd.append("files", f);
    note("upload-msg", "Uploading…");
    try {
      const r = await api("/upload", { method: "POST", body: fd });
      const parts = [];
      if (r.saved.length) parts.push("Saved: " + r.saved.join(", "));
      if (r.duplicates.length) parts.push("Already present: " + r.duplicates.join(", "));
      if (r.rejected_unsupported.length) parts.push("Rejected: " + r.rejected_unsupported.join(", "));
      note("upload-msg", parts.join(" · ") + " — " + r.message, r.saved.length ? "ok" : "error");
      $("files").value = "";
      await refresh();
    } catch (err) {
      if (err.message !== "Unauthorized") note("upload-msg", err.message, "error");
    }
  });

  async function startReindex(force) {
    if (force && !window.confirm("Rebuild the whole index from scratch? This can take a while.")) return;
    note("index-msg", "Starting…");
    try {
      const r = await api("/reindex" + (force ? "?force=true" : ""), { method: "POST" });
      note("index-msg", r.message, "ok");
      await refresh();
    } catch (err) {
      if (err.message !== "Unauthorized") note("index-msg", err.message, "error");
    }
  }
  $("reindex").addEventListener("click", () => startReindex(false));
  $("reindex-force").addEventListener("click", () => startReindex(true));

  // If the tab already has a key from earlier, try it.
  if (getKey()) {
    refresh().then(() => show(true)).catch(() => show(false));
  } else {
    show(false);
  }
})();