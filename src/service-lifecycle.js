function changed(previous, next, keys) {
  return keys.some((key) => JSON.stringify(previous[key]) !== JSON.stringify(next[key]));
}

function settingsChanges(previous, next, reconnect = false) {
  return {
    chat: reconnect || changed(previous, next, ["twitchChannels", "youtubeLiveIds", "kickChannels", "youtubeUseCookies"]),
    vr: changed(previous, next, ["openVrOverlay"]),
    alerts: changed(previous, next, ["alerts"]),
    control: changed(previous, next, ["obs", "controlProvider"]),
    appearance: changed(previous, next, ["fontScale", "compactMode", "showBadges", "showTimestamps", "maxMessages", "chatLayout", "supportLayout", "supportHeight"])
  };
}

function createSerialQueue() {
  let pending = Promise.resolve();
  return (operation) => {
    const result = pending.then(operation);
    pending = result.catch(() => {});
    return result;
  };
}

module.exports = { settingsChanges, createSerialQueue };
