const MESSAGE_LIFETIME_MS = 5 * 60 * 1000;
const { layoutOptions } = require("./renderer/chat-layout");

function pruneMessages(messages, maxMessages, now = Date.now()) {
  const cutoff = now - MESSAGE_LIFETIME_MS;
  const remaining = messages.filter((item) => Date.parse(item.timestamp) > cutoff).slice(-maxMessages);
  const changed = remaining.length !== messages.length;
  if (changed) messages.splice(0, messages.length, ...remaining);
  return changed;
}

function overlayPayload(messages, config) {
  pruneMessages(messages, config.maxMessages);
  return { messages, ...layoutOptions(config), fontScale: config.fontScale, compactMode: config.compactMode, showBadges: config.showBadges, showTimestamps: config.showTimestamps };
}

module.exports = { pruneMessages, overlayPayload };
