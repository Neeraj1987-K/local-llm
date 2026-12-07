(() => {
  const messagesEl = document.getElementById("messages");
  const form = document.getElementById("form");
  const input = document.getElementById("input");
  const sendBtn = document.getElementById("send");

  let controller = null;
  let busy = false;
  const conversationHistory = [];

  // Model output is built from text nodes and DOM elements, never interpreted as HTML.
  function addMessage(role, text) {
    const wrap = document.createElement("div");
    wrap.className = "msg " + role;
    const bubble = document.createElement("div");
    bubble.className = "bubble";
    bubble.textContent = text;
    wrap.appendChild(bubble);
    messagesEl.appendChild(wrap);
    scrollDown();
    return {
      wrap,
      bubble,
      text: "",
      sources: [],
      streamTimer: null,
      lastPaintedLength: 0,
    };
  }

  function scrollDown() {
    messagesEl.scrollTop = messagesEl.scrollHeight;
  }

  function setStreamingText(bot) {
    bot.bubble.classList.remove("typing");
    bot.bubble.classList.add("streaming");
    bot.bubble.textContent = bot.text;
    bot.lastPaintedLength = bot.text.length;
    scrollDown();
  }

  function scheduleStreamingPaint(bot) {
    if (bot.streamTimer) return;
    bot.streamTimer = setTimeout(() => {
      bot.streamTimer = null;
      if (bot.text.length !== bot.lastPaintedLength) setStreamingText(bot);
    }, 1000);
  }

  function stopStreamingPaint(bot) {
    if (bot.streamTimer) clearTimeout(bot.streamTimer);
    bot.streamTimer = null;
    bot.bubble.classList.remove("streaming");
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

  function renderFeedback(bot) {
    const feedback = document.createElement("section");
    feedback.className = "answer-feedback";

    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "feedback-toggle";
    toggle.textContent = "Improve this answer";

    const formEl = document.createElement("form");
    formEl.className = "feedback-form";
    formEl.hidden = true;

    const label = document.createElement("label");
    label.textContent = "What should this answer have included or done differently?";
    const textarea = document.createElement("textarea");
    textarea.rows = 3;
    textarea.maxLength = 2000;
    textarea.minLength = 3;
    textarea.required = true;
    textarea.placeholder = "For example: include the deadline and exceptions; skip the general introduction.";
    label.appendChild(textarea);

    const submit = document.createElement("button");
    submit.type = "submit";
    submit.textContent = "Save feedback";
    const status = document.createElement("p");
    status.className = "feedback-status";

    toggle.addEventListener("click", () => {
      formEl.hidden = !formEl.hidden;
      toggle.textContent = formEl.hidden ? "Improve this answer" : "Cancel feedback";
      if (!formEl.hidden) textarea.focus();
    });

    formEl.addEventListener("submit", async (event) => {
      event.preventDefault();
      const expected = textarea.value.trim();
      if (expected.length < 3) return;
      submit.disabled = true;
      status.textContent = "Saving…";
      status.classList.remove("error");
      try {
        const response = await fetch("/ask/feedback", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            question: bot.question,
            answer: bot.text,
            expected,
          }),
        });
        let payload = {};
        try { payload = await response.json(); } catch { /* use the generic message */ }
        if (!response.ok) throw new Error(payload.error || "Could not save feedback.");
        status.textContent = "Saved. I’ll use this guidance for relevant future answers.";
        textarea.disabled = true;
        submit.hidden = true;
        toggle.hidden = true;
      } catch (error) {
        status.textContent = error.message || "Could not save feedback. Please try again.";
        status.classList.add("error");
        submit.disabled = false;
      }
    });

    formEl.append(label, submit, status);
    feedback.append(toggle, formEl);
    bot.wrap.appendChild(feedback);
  }

  function appendInline(parent, text) {
    const pattern = /\[([^\]]+)\]\(([^)\s]+)\)|\*\*(.+?)\*\*|__(.+?)__|\*(?!\*)(.+?)\*(?!\*)|_(?!_)(.+?)_(?!_)|`([^`]+)`/g;
    let last = 0;
    for (const match of text.matchAll(pattern)) {
      parent.appendChild(document.createTextNode(text.slice(last, match.index)));
      if (match[1]) {
        let url;
        try { url = new URL(match[2], window.location.href); } catch { url = null; }
        if (url && ["http:", "https:", "mailto:"].includes(url.protocol)) {
          const link = document.createElement("a");
          link.href = url.href;
          link.textContent = match[1];
          link.target = "_blank";
          link.rel = "noopener noreferrer";
          parent.appendChild(link);
        } else {
          parent.appendChild(document.createTextNode(match[0]));
        }
      } else {
        const tag = match[3] || match[4] ? "strong" : match[5] || match[6] ? "em" : "code";
        const element = document.createElement(tag);
        element.textContent = match[3] || match[4] || match[5] || match[6] || match[7];
        parent.appendChild(element);
      }
      last = match.index + match[0].length;
    }
    parent.appendChild(document.createTextNode(text.slice(last)));
  }

  function isBlockStart(lines, index) {
    const line = lines[index];
    return /^ {0,3}(?:#{1,6}\s|```|>|[-*_]\s*[-*_][-*_]|[-*+]\s+|\d+[.)]\s+)/.test(line) ||
      (line.includes("|") && /^\s*\|?[-: ]+\|[-|: ]+\|?\s*$/.test(lines[index + 1] ?? ""));
  }

  function tableCells(line) {
    return line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((cell) => cell.trim());
  }

  function renderMarkdown(container, markdown) {
    container.replaceChildren();
    const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
    let i = 0;

    while (i < lines.length) {
      const line = lines[i];
      if (!line.trim()) { i++; continue; }

      const fence = line.match(/^ {0,3}```([\w-]*)\s*$/);
      if (fence) {
        const code = [];
        i++;
        while (i < lines.length && !/^ {0,3}```\s*$/.test(lines[i])) code.push(lines[i++]);
        if (i < lines.length) i++;
        const pre = document.createElement("pre");
        const block = document.createElement("code");
        if (fence[1]) block.className = `language-${fence[1]}`;
        block.textContent = code.join("\n");
        pre.appendChild(block);
        container.appendChild(pre);
        continue;
      }

      const heading = line.match(/^ {0,3}(#{1,6})\s+(.+?)\s*#*\s*$/);
      if (heading) {
        const element = document.createElement(`h${heading[1].length}`);
        appendInline(element, heading[2]);
        container.appendChild(element);
        i++;
        continue;
      }

      if (/^ {0,3}(?:[-*_]\s*){3,}$/.test(line)) {
        container.appendChild(document.createElement("hr"));
        i++;
        continue;
      }

      if (line.includes("|") && /^\s*\|?[-: ]+\|[-|: ]+\|?\s*$/.test(lines[i + 1] ?? "")) {
        const table = document.createElement("table");
        const head = document.createElement("thead");
        const headRow = document.createElement("tr");
        for (const cell of tableCells(line)) {
          const th = document.createElement("th");
          appendInline(th, cell);
          headRow.appendChild(th);
        }
        head.appendChild(headRow);
        table.appendChild(head);
        i += 2;
        const body = document.createElement("tbody");
        while (i < lines.length && lines[i].includes("|") && lines[i].trim()) {
          const row = document.createElement("tr");
          for (const cell of tableCells(lines[i++])) {
            const td = document.createElement("td");
            appendInline(td, cell);
            row.appendChild(td);
          }
          body.appendChild(row);
        }
        table.appendChild(body);
        container.appendChild(table);
        continue;
      }

      const list = line.match(/^(\s*)([-*+]|\d+[.)])\s+(.+)$/);
      if (list) {
        const ordered = /^\d/.test(list[2]);
        const element = document.createElement(ordered ? "ol" : "ul");
        while (i < lines.length) {
          const item = lines[i].match(/^(\s*)([-*+]|\d+[.)])\s+(.+)$/);
          if (!item || /^\d/.test(item[2]) !== ordered) break;
          const li = document.createElement("li");
          appendInline(li, item[3]);
          element.appendChild(li);
          i++;
        }
        container.appendChild(element);
        continue;
      }

      if (/^ {0,3}>/.test(line)) {
        const quote = document.createElement("blockquote");
        while (i < lines.length && /^ {0,3}>/.test(lines[i])) {
          const p = document.createElement("p");
          appendInline(p, lines[i++].replace(/^ {0,3}>\s?/, ""));
          quote.appendChild(p);
        }
        container.appendChild(quote);
        continue;
      }

      const paragraph = [];
      while (i < lines.length && lines[i].trim() && (paragraph.length === 0 || !isBlockStart(lines, i))) {
        paragraph.push(lines[i++].trim());
      }
      const p = document.createElement("p");
      appendInline(p, paragraph.join(" "));
      container.appendChild(p);
    }
  }

  function handleEvent(raw, bot) {
    let event = "message";
    let data = "";
    for (const line of raw.split("\n")) {
      if (line.startsWith("event:")) event = line.slice(6).trim();
      else if (line.startsWith("data:")) data += line.slice(5).trim();
    }
    if (!data) return false;
    let payload;
    try { payload = JSON.parse(data); } catch { return false; }

    if (event === "status") {
      if (!bot.text) bot.bubble.textContent = payload.message + "…";
    } else if (event === "sources") {
      bot.sources = payload;
    } else if (event === "token") {
      bot.text += payload.text;
      bot.streamPending = true;
      if (!bot.lastPaintedLength) setStreamingText(bot);
      scheduleStreamingPaint(bot);
    } else if (event === "done") {
      stopStreamingPaint(bot);
      bot.bubble.classList.remove("typing");
      if (!bot.text) bot.bubble.textContent = "I didn’t get an answer. Please try again.";
      else {
        renderMarkdown(bot.bubble, bot.text);
        renderSources(bot);
        renderFeedback(bot);
      }
      scrollDown();
      return true;
    } else if (event === "error") {
      stopStreamingPaint(bot);
      bot.bubble.classList.remove("typing");
      bot.bubble.classList.add("error");
      bot.text = [bot.text, payload.message || "Something went wrong. Please try again."]
        .filter(Boolean).join("\n\n");
      bot.bubble.textContent = bot.text;
      return true;
    }
    return false;
  }

  // POST + streaming, so we read the SSE stream by hand (EventSource only supports GET).
  async function readEvents(res, bot) {
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let finished = false;
    const consume = (raw) => { finished = handleEvent(raw, bot) || finished; };
    const drain = () => {
      let idx;
      while ((idx = buffer.indexOf("\n\n")) !== -1) {
        consume(buffer.slice(0, idx));
        buffer = buffer.slice(idx + 2);
      }
    };
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      drain();
    }
    buffer += decoder.decode();
    drain();
    if (buffer.trim()) consume(buffer);
    if (!finished) throw new Error("The answer stream ended before completion. Please try again.");
  }

  async function ask(question, bot, signal, allowKeyPrompt = true) {
    const headers = { "Content-Type": "application/json" };

    const res = await fetch("/ask/events", {
      method: "POST",
      headers,
      body: JSON.stringify({
        question,
        show_sources: true,
        history: conversationHistory.map((turn) => ({ ...turn })),
      }),
      signal,
    });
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
    bot.question = question;
    bot.bubble.classList.add("typing");

    controller = new AbortController();
    setBusy(true);
    try {
      await ask(question, bot, controller.signal);
      if (bot.text.trim()) {
        conversationHistory.push({ role: "user", content: question });
        conversationHistory.push({ role: "assistant", content: bot.text.trim() });
        while (conversationHistory.length > 4) conversationHistory.shift();
      }
    } catch (err) {
      bot.bubble.classList.remove("typing");
      if (err.name === "AbortError") {
        stopStreamingPaint(bot);
        bot.bubble.textContent = bot.text ? bot.text + "\n\n(stopped)" : "(stopped)";
      } else {
        stopStreamingPaint(bot);
        bot.bubble.classList.add("error");
        bot.text = [bot.text, err.message || "Something went wrong. Please try again."]
          .filter(Boolean).join("\n\n");
        bot.bubble.textContent = bot.text;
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