(function (root) {
  const platforms = { twitch: "Twitch", youtube: "YouTube", kick: "Kick", other: "Donations" };

  function layoutOptions(config) {
    return {
      chatLayout: ["columns", "rows", "pages"].includes(config.chatLayout) ? config.chatLayout : "combined",
      supportLayout: ["combined", "columns", "rows", "pages"].includes(config.supportLayout) ? config.supportLayout : "inline",
      supportHeight: Math.max(15, Math.min(50, Number(config.supportHeight) || 28)),
      activePlatforms: config.activePlatforms || [
        config.twitchChannels?.length && "twitch", config.youtubeLiveIds?.length && "youtube", config.kickChannels?.length && "kick"
      ].filter(Boolean)
    };
  }

  function laneFor(item, options) {
    const support = Boolean(item.support) && options.supportLayout !== "inline";
    const split = ["columns", "rows", "pages"].includes(support ? options.supportLayout : options.chatLayout);
    return `${support ? "support" : "chat"}:${split ? (Object.hasOwn(platforms, item.platform) ? item.platform : "other") : "all"}`;
  }

  function createLayout(container, empty, onPageChange = () => {}) {
    const lanes = new Map();
    const following = new WeakMap();
    const selected = { chat: "", support: "" };
    let options;
    function mode(kind) { return kind === "chat" ? options.chatLayout : options.supportLayout; }
    function makeRow(kind) {
      const wrapper = document.createElement("div");
      wrapper.className = `chat-group chat-${kind}-group`;
      const nav = document.createElement("div");
      nav.className = "chat-page-nav";
      const previous = document.createElement("button");
      previous.type = "button";
      previous.textContent = "‹";
      previous.setAttribute("aria-label", `Previous ${kind} platform`);
      const label = document.createElement("span");
      label.className = "chat-page-label";
      const next = document.createElement("button");
      next.type = "button";
      next.textContent = "›";
      next.setAttribute("aria-label", `Next ${kind} platform`);
      previous.onclick = () => step(kind, -1);
      next.onclick = () => step(kind, 1);
      nav.append(previous, label, next);
      const row = document.createElement("div");
      row.className = `chat-lane-row ${kind === "chat" ? "chat-main-row" : "chat-support-row"}`;
      row.dataset.mode = mode(kind);
      let start;
      let suppressClick = false;
      row.addEventListener("pointerdown", (event) => { start = { x: event.clientX, y: event.clientY }; });
      row.addEventListener("pointerup", (event) => {
        if (!start || mode(kind) !== "pages") return;
        const dx = event.clientX - start.x;
        const dy = event.clientY - start.y;
        start = undefined;
        if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.4) {
          step(kind, dx < 0 ? 1 : -1);
          suppressClick = true;
          setTimeout(() => { suppressClick = false; }, 0);
          event.preventDefault();
        }
      });
      row.addEventListener("pointercancel", () => { start = undefined; });
      row.addEventListener("click", (event) => { if (suppressClick) { event.preventDefault(); event.stopPropagation(); } }, true);
      wrapper.append(nav, row);
      return wrapper;
    }
    function ensureLane(key) {
      if (lanes.has(key)) return lanes.get(key);
      const [kind, platform] = key.split(":");
      const section = document.createElement("section");
      section.className = "chat-lane";
      const heading = document.createElement("h3");
      heading.className = "chat-lane-title";
      heading.textContent = platform === "all" ? (kind === "support" ? "All donations" : "Chat") : platforms[platform];
      heading.dataset.platform = platform;
      const list = document.createElement("div");
      list.className = "chat-lane-messages";
      following.set(list, true);
      list.addEventListener("scroll", () => {
        if (list.clientHeight) following.set(list, list.scrollHeight - list.scrollTop - list.clientHeight < 48);
      });
      let drag;
      let dragged = false;
      list.addEventListener("pointerdown", (event) => {
        if (event.pointerType === "touch") return;
        if (event.button !== 0) return;
        dragged = false;
        drag = { x: event.clientX, y: event.clientY, scroll: list.scrollTop, id: event.pointerId };
      });
      list.addEventListener("pointermove", (event) => {
        if (!drag || drag.id !== event.pointerId) return;
        const dy = event.clientY - drag.y;
        const dx = event.clientX - drag.x;
        if (!dragged && (Math.abs(dy) < 7 || Math.abs(dy) <= Math.abs(dx))) return;
        if (!dragged) list.setPointerCapture(event.pointerId);
        dragged = true;
        list.scrollTop = drag.scroll - dy;
        event.preventDefault();
      });
      const endDrag = () => { drag = undefined; if (dragged) setTimeout(() => { dragged = false; }, 0); };
      list.addEventListener("pointerup", endDrag);
      list.addEventListener("pointercancel", endDrag);
      list.addEventListener("click", (event) => { if (dragged) { event.preventDefault(); event.stopPropagation(); } }, true);
      section.append(heading, list);
      lanes.set(key, { section, list });
      return lanes.get(key);
    }

    function arrange(config) {
      const next = layoutOptions(config);
      if (JSON.stringify(options) === JSON.stringify(next)) return;
      options = next;
      const existing = [...container.querySelectorAll(".message:not([data-mirror])")].sort((a, b) => Number(a.dataset.order) - Number(b.dataset.order));
      const chat = makeRow("chat");
      const support = makeRow("support");
      const paidTitle = document.createElement("div");
      paidTitle.className = "chat-support-title";
      paidTitle.textContent = "Donations";
      lanes.clear();
      container.classList.add("partitioned-chat");
      container.classList.toggle("split-chat", ["columns", "rows"].includes(options.chatLayout));
      container.classList.toggle("separate-support", options.supportLayout !== "inline");
      container.style.setProperty("--support-height", `${options.supportHeight}%`);
      container.replaceChildren(chat, paidTitle, support, empty);
      for (const kind of ["chat", "support"]) {
        if (kind === "support" && options.supportLayout === "inline") continue;
        const split = ["columns", "rows", "pages"].includes(mode(kind));
        const keys = split ? options.activePlatforms : ["all"];
        for (const platform of keys) ensureLane(`${kind}:${platform}`);
        if (kind === "support" && mode(kind) === "pages") ensureLane("support:all");
      }
      for (const node of existing) append(node);
      syncLanes();
      scrollAll();
    }

    function syncLanes() {
      for (const [key, lane] of lanes) {
        const platform = key.split(":")[1];
        if (platform !== "all" && !options.activePlatforms.includes(platform) && !lane.list.children.length && lane.section.isConnected) {
          lane.section.remove();
          lanes.delete(key);
        }
      }
      const ordered = [...lanes].sort(([a], [b]) => {
        const rank = (key) => Object.keys(platforms).indexOf(key.split(":")[1]);
        return rank(a) - rank(b);
      });
      for (const kind of ["chat", "support"]) {
        const row = container.querySelector(kind === "support" ? ".chat-support-row" : ".chat-main-row");
        if (!row) continue;
        const sections = ordered.filter(([key]) => key.startsWith(`${kind}:`));
        sections.forEach(([, lane], index) => {
          if (row.children[index] !== lane.section) row.insertBefore(lane.section, row.children[index] || null);
        });
        const keys = sections.map(([key]) => key);
        if (!keys.includes(selected[kind])) selected[kind] = keys[0] || "";
        sections.forEach(([key, lane]) => { lane.section.hidden = mode(kind) === "pages" && key !== selected[kind]; });
        const nav = row.previousElementSibling;
        nav.hidden = mode(kind) !== "pages" || !keys.length;
        for (const button of nav.querySelectorAll("button")) button.disabled = keys.length < 2;
        const index = keys.indexOf(selected[kind]);
        const platform = selected[kind].split(":")[1];
        nav.querySelector(".chat-page-label").textContent = index < 0 ? "No platforms" : `${platforms[platform] || (kind === "support" ? "All donations" : "Chat")}  ${index + 1}/${keys.length}`;
      }
      empty.hidden = Boolean(container.querySelector(".message"));
    }

    function step(kind, direction) {
      const keys = [...lanes.keys()].filter((key) => key.startsWith(`${kind}:`)).sort((a, b) => Object.keys(platforms).indexOf(a.split(":")[1]) - Object.keys(platforms).indexOf(b.split(":")[1]));
      if (keys.length < 2 || mode(kind) !== "pages") return;
      selected[kind] = keys[(keys.indexOf(selected[kind]) + direction + keys.length) % keys.length];
      syncLanes();
      const list = lanes.get(selected[kind]).list;
      list.scrollTop = list.scrollHeight;
      onPageChange(kind, selected[kind]);
    }

    function setPages(pages) {
      for (const kind of ["chat", "support"]) {
        if (pages?.[kind] && selected[kind] !== pages[kind]) {
          selected[kind] = pages[kind];
          const list = lanes.get(selected[kind])?.list;
          if (list) requestAnimationFrame(() => { list.scrollTop = list.scrollHeight; });
        }
      }
      syncLanes();
    }

    function append(node) {
      const key = laneFor({ platform: node.dataset.platform, support: node.dataset.support === "true" }, options);
      const lane = ensureLane(key);
      const stick = following.get(lane.list) !== false;
      lane.list.append(node);
      if (key.startsWith("support:") && mode("support") === "pages" && key !== "support:all") {
        const combined = ensureLane("support:all").list;
        const copy = node.cloneNode(true);
        copy.dataset.mirror = "true";
        prepareMessage(copy);
        copy.addEventListener("click", () => node.click());
        const stickCombined = following.get(combined) !== false;
        combined.append(copy);
        if (stickCombined) followBottom(combined);
      }
      syncLanes();
      if (stick) followBottom(lane.list);
    }

    function followBottom(list) {
      list.scrollTop = list.scrollHeight;
      following.set(list, true);
      requestAnimationFrame(() => {
        if (following.get(list) !== false) list.scrollTop = list.scrollHeight;
      });
    }

    function scrollAll() {
      for (const { list } of lanes.values()) followBottom(list);
    }

    function followImage(image) {
      const list = image.closest(".chat-lane-messages");
      if (list && following.get(list) !== false) followBottom(list);
    }

    function prepareMessage(node) {
      const text = node.querySelector(".message-text, .text");
      if (!text) return;
      const length = text.textContent.length;
      if (length < 100) return;
      node.classList.add("long-chat-message");
      text.title = text.textContent;
      text.addEventListener("click", (event) => {
        if (!node.closest('[data-mode="columns"]')) return;
        node.classList.toggle("expanded-chat-message");
        event.stopPropagation();
      });
    }

    function trim(limit) {
      const nodes = [...container.querySelectorAll(".message:not([data-mirror])")].sort((a, b) => Number(a.dataset.order) - Number(b.dataset.order));
      for (const node of nodes.slice(0, Math.max(0, nodes.length - limit))) remove(node);
      syncLanes();
    }

    function remove(node) {
      for (const copy of container.querySelectorAll(".message[data-mirror]")) if (copy.dataset.order === node.dataset.order) copy.remove();
      node.remove();
    }

    function clear() {
      for (const { list } of lanes.values()) list.replaceChildren();
      syncLanes();
    }

    function scrollBy(direction) {
      for (const { list } of lanes.values()) list.scrollBy({ top: direction * Math.max(120, list.clientHeight * 0.65), behavior: "smooth" });
    }

    return { arrange, append, trim, clear, scrollAll, scrollBy, syncLanes, setPages, step, remove, followImage, prepareMessage };
  }

  const api = { layoutOptions, laneFor, createLayout, platformLabel: (platform) => Object.hasOwn(platforms, platform) ? platforms[platform] : platform };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.chatLayout = api;
})(globalThis);
