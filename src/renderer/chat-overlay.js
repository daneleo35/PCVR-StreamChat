const target = document.getElementById("messages");
const rows = new Map();
const empty = target.querySelector(".empty");
let pageChange;
const chatLanes = window.chatLayout.createLayout(target, empty, (kind, key) => { pageChange = { kind, key }; });
window.takeChatPageChange = () => { const change = pageChange; pageChange = undefined; return change; };
let controllerDrag;
window.handleControllerInput = (input) => {
  if (input.type === "down") {
    const hit = document.elementFromPoint(input.x, input.y);
    const list = hit?.closest(".chat-lane-messages");
    controllerDrag = { x: input.x, y: input.y, list, scroll: list?.scrollTop || 0, button: hit?.closest("button, .long-chat-message .text"), moved: false };
  } else if (input.type === "move" && controllerDrag) {
    const dx = input.x - controllerDrag.x;
    const dy = input.y - controllerDrag.y;
    if (Math.max(Math.abs(dx), Math.abs(dy)) > 7) controllerDrag.moved = true;
    if (controllerDrag.list && Math.abs(dy) > Math.abs(dx)) controllerDrag.list.scrollTop = controllerDrag.scroll - dy;
  } else if (input.type === "up" && controllerDrag) {
    const dx = input.x - controllerDrag.x;
    const dy = input.y - controllerDrag.y;
    if (controllerDrag.list && Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.4) {
      const kind = controllerDrag.list.closest(".chat-support-row") ? "support" : "chat";
      chatLanes.step(kind, dx < 0 ? 1 : -1);
    } else if (!controllerDrag.moved) controllerDrag.button?.click();
    controllerDrag = undefined;
  } else if (input.type === "scroll") {
    const list = document.elementFromPoint(input.x, input.y)?.closest(".chat-lane-messages");
    if (list) list.scrollTop -= input.deltaY || 0;
  }
};
let messageOrder = 0;

function element(tag, className, content) {
  const node = document.createElement(tag);
  node.className = className;
  if (content !== undefined) node.textContent = content;
  return node;
}

function renderMessage(item) {
  const article = element("article", "message");
  article.dataset.order = String(++messageOrder);
  article.dataset.platform = item.platform;
  article.dataset.support = String(Boolean(item.support));
  const row = element("div", "row");
  const meta = element("div", "meta");
  const platform = element("span", `platform ${item.platform}`, window.chatLayout.platformLabel(item.platform));
  const author = element("span", "author", item.demo ? `[Demo] ${item.author.replace(/^Demo/, "")}` : item.author);
  if (item.color) author.style.setProperty("--author-color", item.color);
  const time = element("time", "time", new Date(item.timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }));
  const badges = element("span", "badges", (item.badges || []).join(" · "));
  meta.append(platform, author, time, badges);
  if (item.support) meta.append(element("span", "chat-support-amount", [item.support.kind, item.support.amount].filter(Boolean).join(" · ")));
  const text = element("p", `text ${item.platform}`);
  const parts = item.parts?.length ? item.parts : [{ text: item.text }];
  for (const part of parts) {
    let url;
    try { url = new URL(part.url); } catch {}
    if (part.type === "emote" && url && ["https:", "http:"].includes(url.protocol)) {
      const image = element("img", "emote");
      image.alt = part.name || "emote";
      const fallbacks = [...(part.fallbackUrls || [])];
      image.addEventListener("error", () => {
        const next = fallbacks.shift();
        if (next && /^https?:\/\//i.test(next)) image.src = next;
        else image.replaceWith(document.createTextNode(image.alt));
      });
      image.addEventListener("load", () => chatLanes.followImage(image));
      image.src = url.href;
      text.append(image);
    } else text.append(document.createTextNode(part.text || ""));
  }
  row.append(meta, text);
  article.append(row);
  chatLanes.prepareMessage(article);
  return article;
}

window.updateChatOverlay = async (payload) => {
  chatLanes.arrange(payload);
  document.body.style.setProperty("--font-scale", payload.fontScale);
  document.body.classList.toggle("compact", payload.compactMode);
  document.body.classList.toggle("show-time", payload.showTimestamps);
  document.body.classList.toggle("show-badges", payload.showBadges);
  const ids = new Set(payload.messages.map((item) => item.id));
  for (const [id, node] of rows) {
    if (!ids.has(id)) { chatLanes.remove(node); rows.delete(id); }
  }
  const newImages = [];
  for (const item of payload.messages) {
    if (rows.has(item.id)) continue;
    const node = renderMessage(item);
    rows.set(item.id, node);
    chatLanes.append(node);
    newImages.push(...node.querySelectorAll("img"));
  }
  chatLanes.syncLanes();
  chatLanes.setPages(payload.pages);
  if (newImages.length) await Promise.race([Promise.all(newImages.map((image) => image.decode().catch(() => {}))), new Promise((resolve) => setTimeout(resolve, 100))]);
};
