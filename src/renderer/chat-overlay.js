const target = document.getElementById("messages");
const rows = new Map();

function element(tag, className, content) {
  const node = document.createElement(tag);
  node.className = className;
  if (content !== undefined) node.textContent = content;
  return node;
}

function renderMessage(item) {
  const article = element("article", "message");
  const row = element("div", "row");
  const meta = element("div", "meta");
  const platform = element("span", `platform ${item.platform}`, item.platform);
  const author = element("span", "author", item.author);
  if (item.color) author.style.setProperty("--author-color", item.color);
  const time = element("time", "time", new Date(item.timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }));
  const badges = element("span", "badges", (item.badges || []).join(" · "));
  meta.append(platform, author, time, badges);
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
      image.src = url.href;
      text.append(image);
    } else text.append(document.createTextNode(part.text || ""));
  }
  row.append(meta, text);
  article.append(row);
  return article;
}

window.updateChatOverlay = async (payload) => {
  document.body.style.setProperty("--font-scale", payload.fontScale);
  document.body.classList.toggle("compact", payload.compactMode);
  document.body.classList.toggle("show-time", payload.showTimestamps);
  document.body.classList.toggle("show-badges", payload.showBadges);
  const ids = new Set(payload.messages.map((item) => item.id));
  for (const [id, node] of rows) {
    if (!ids.has(id)) { node.remove(); rows.delete(id); }
  }
  target.querySelector(".empty")?.remove();
  for (const item of payload.messages) {
    if (rows.has(item.id)) continue;
    const node = renderMessage(item);
    rows.set(item.id, node);
    target.append(node);
  }
  if (!rows.size) target.append(element("div", "empty", "Waiting for chat"));
  target.scrollTop = target.scrollHeight;
  await Promise.race([Promise.all([...target.querySelectorAll("img")].map((image) => image.decode().catch(() => {}))), new Promise((resolve) => setTimeout(resolve, 200))]);
  target.scrollTop = target.scrollHeight;
};
