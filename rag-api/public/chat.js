(() => {
  const messagesEl = document.getElementById("messages");
  const form = document.getElementById("form");
  const input = document.getElementById("input");
  const sendBtn = document.getElementById("send");

  let controller = null;
  let busy = false;

  // All text is inserted with textContent, never innerHTML, so model or document text can't inject HTML.
  function addMessage(role, text) {
    const wrap = document.createElement("div");
    wrap.className = "msg " + role;
    const bubble = document.createElement("div");
    bubble.className = "bubble";
    bubble.textContent = text;
    wrap.appendChild(bubble);
    messagesEl.appendChild(wrap);
    scrollDown();
    return { wrap, bubble, text: "", sources: [] };
  }

  function scrollDown() {
    messagesEl.scrollTop = messagesEl.scrollHeight;
  }

  function setBusy(value) {
    busy = value;
    sendBtn.textContent = value ? "Stop" : "Send";
    sendBtn.classList.toggle("stop", value);
    input.disabled = value;
  }

  function autoGrow() {
    input.style.height = "auto";
    input.style.height = Math.min(input.scrollHeight, 140) + "px";
  }

  function renderSources(bot) {
    if (!bot.sources.length) return;
    const el = document.createElement("div");
    el.className = "sources";
    el.textContent = "Sources: " + bot.sources.map((s) => s.file).join(", ");
    bot.wrap.appendChild(el);
  }

  function handleEvent(raw, bot) {
    let event = "message";
    let data = "";
    for (const line of raw.split("\n")) {
      if (line.startsWith("event:")) event = line.slice(6).trim();
      else if (line.startsWith("data:")) data += line.slice(5).trim();
    }
    if (!data) return;
    let payload;
    try { payload = JSON.parse(data); } catch { return; }

    if (event === "status") {
      if (!bot.text) bot.bubble.textContent = payload.message + "…";
    } else if (event === "sources") {
      bot.sources = payload;
    } else if (event === "token") {
      if (!bot.text) bot.bubble.classList.remove("typing");
      bot.text += payload.text;
      bot.bubble.textContent = bot.text;
      scrollDown();
    } else if (event === "done") {
      bot.bubble.classList.remove("typing");
      if (!bot.text) bot.bubble.textContent = "I didn’t get an answer. Please try again.";
      else renderSources(bot);
    } else if (event === "error") {
      bot.bubble.classList.remove("typing");
      bot.bubble.classList.add("error");
      bot.bubble.textContent = payload.message || "Something went wrong. Please try again.";
    }
  }

  // POST + streaming, so we read the SSE stream by hand (EventSource only supports GET).
  async function readEvents(res, bot) {
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let idx;
      while ((idx = buffer.indexOf("\n\n")) !== -1) {
        handleEvent(buffer.slice(0, idx), bot);
        buffer = buffer.slice(idx + 2);
      }
    }
  }

  async function ask(question, bot, signal, allowKeyPrompt = true) {
    const headers = { "Content-Type": "application/json" };
    const key = sessionStorage.getItem("chatKey");
    if (key) headers.Authorization = "Bearer " + key;

    const res = await fetch("/ask/events", {
      method: "POST",
      headers,
      body: JSON.stringify({ question, show_sources: true }),
      signal,
    });

    // Only relevant if you set CHAT_API_KEYS on the server.
    if (res.status === 401 && allowKeyPrompt) {
      const k = window.prompt("This assistant needs an access key. Enter it here:");
      if (k) {
        sessionStorage.setItem("chatKey", k.trim());
        return ask(question, bot, signal, false);
      }
    }
    if (!res.ok) {
      let msg = "";
      try { msg = (await res.json()).error; } catch { /* not JSON */ }
      if (!msg && res.status === 429) msg = "Too many requests. Please wait a moment.";
      throw new Error(msg || "Request failed (" + res.status + ")");
    }
    await readEvents(res, bot);
  }

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (busy) { if (controller) controller.abort(); return; }

    const question = input.value.trim();
    if (!question) return;
    input.value = "";
    autoGrow();

    addMessage("user", question);
    const bot = addMessage("bot", "Searching documents…");
    bot.bubble.classList.add("typing");

    controller = new AbortController();
    setBusy(true);
    try {
      await ask(question, bot, controller.signal);
    } catch (err) {
      bot.bubble.classList.remove("typing");
      if (err.name === "AbortError") {
        bot.bubble.textContent = bot.text ? bot.text + "\n\n(stopped)" : "(stopped)";
      } else {
        bot.bubble.classList.add("error");
        bot.bubble.textContent = err.message || "Something went wrong. Please try again.";
      }
    } finally {
      setBusy(false);
      controller = null;
      input.focus();
    }
  });

  input.addEventListener("input", autoGrow);
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      form.requestSubmit();
    }
  });

  addMessage("bot", "Hi! Ask me anything about the documents, and I’ll answer from them.");
  input.focus();
})();