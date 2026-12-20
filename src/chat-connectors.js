function createConnectors({ tmi, WebSocket, status, message, debugLog, cleanError, refreshGlobalEmoteCaches, buildTwitchMessageParts, shortYouTubeSource, resolveYouTubeTarget, fetchYouTubeLivePage, isExplicitYouTubeVideoSource, fetchYouTubeChat, flattenYouTubeMessage, buildYouTubeMessageParts, getYouTubeBadges, fetchKickChatroomId, parseJson, parseKickMessage, YOUTUBE_RETRY_MS, KICK_RETRY_MS, KICK_PUSHER_KEY }) {
  function createTwitchConnector(channels) {
    let client;
    let reconnectTimer;
    let shouldRun = true;

    return {
      label: "Twitch",
      async start() {
        const connector = this;
        shouldRun = true;
        status("Twitch", "connecting", channels.join(", "));
        await refreshGlobalEmoteCaches().catch((error) => debugLog(`Emote cache load failed: ${cleanError(error)}`));
        if (!shouldRun) return;

        client = new tmi.Client({
          connection: { reconnect: false, secure: true },
          channels
        });

        client.on("message", (channel, userstate, text, self) => {
          if (self || !shouldRun) return;
          message({
            platform: "twitch",
            channel: channel.replace(/^#/, ""),
            author: userstate["display-name"] || userstate.username || "viewer",
            text,
            platformMessageId: userstate.id,
            platformAuthorId: userstate["user-id"] || "",
            parts: buildTwitchMessageParts(text, userstate.emotes),
            color: userstate.color || "#a970ff",
            badges: Object.keys(userstate.badges || {})
          });
        });

        client.on("connected", () => {
          if (shouldRun) status("Twitch", "connected", channels.join(", "));
          else client.disconnect().catch(() => {});
        });
        client.on("disconnected", (reason) => {
          if (!shouldRun) return;
          status("Twitch", "disconnected", reason);
          scheduleReconnect();
        });

        await client.connect().catch((error) => {
          if (!shouldRun) return;
          status("Twitch", "error", cleanError(error));
          scheduleReconnect();
        });

        function scheduleReconnect() {
          if (!shouldRun || reconnectTimer) return;
          reconnectTimer = setTimeout(() => {
            reconnectTimer = undefined;
            if (shouldRun) connector.start().catch((error) => status("Twitch", "error", cleanError(error)));
          }, 10000);
        }
      },
      async stop() {
        shouldRun = false;
        clearTimeout(reconnectTimer);
        if (client) await client.disconnect().catch(() => {});
      }
    };
  }

  function createYouTubeConnector(source) {
    let interval;
    let retryTimer;
    let shouldRun = true;
    let options;
    const statusSource = `YouTube ${shortYouTubeSource(source)}`;

    return {
      label: statusSource,
      async start() {
        shouldRun = true;
        await connect();
      },
      async stop() {
        shouldRun = false;
        clearTimeout(interval);
        clearTimeout(retryTimer);
      }
    };

    async function connect() {
      clearTimeout(interval);
      clearTimeout(retryTimer);
      interval = undefined;
      retryTimer = undefined;

      if (!shouldRun) {
        return;
      }

        let target;
        try {
          target = await resolveYouTubeTarget(source);
        } catch (error) {
          if (!shouldRun) return;
          status(statusSource, "error", cleanError(error));
          scheduleYouTubeRetry(statusSource, error);
          return;
        }

        try {
          if (!shouldRun) return;
          status(statusSource, "connecting", target.label);
          options = await fetchYouTubeLivePage(target.options);
          if (!shouldRun) return;
          status(statusSource, "connected", `${options.liveId}: waiting for messages`);
          await pollYouTubeChat(statusSource, options);

          schedulePoll();
        } catch (error) {
          if (!shouldRun) return;
          const state = isExplicitYouTubeVideoSource(source) ? "error" : "idle";
          status(statusSource, state, `${cleanError(error)}. Retrying in ${Math.round(YOUTUBE_RETRY_MS / 1000)}s.`);
          scheduleYouTubeRetry(statusSource, error);
        }
    }

    function schedulePoll() {
      if (!shouldRun) return;
      interval = setTimeout(async () => {
        try {
          await pollYouTubeChat(statusSource, options);
          schedulePoll();
        } catch (error) {
          if (shouldRun) scheduleYouTubeRetry(statusSource, error);
        }
      }, 1250);
    }

    function scheduleYouTubeRetry(sourceLabel, error) {
      clearTimeout(interval);
      clearTimeout(retryTimer);
      if (!shouldRun) {
        return;
      }

      const detail = `${cleanError(error)}. Polling for a live chat every ${Math.round(YOUTUBE_RETRY_MS / 1000)}s.`;
      status(sourceLabel, isExplicitYouTubeVideoSource(source) ? "retrying" : "idle", detail);
      retryTimer = setTimeout(() => connect().catch((retryError) => scheduleYouTubeRetry(sourceLabel, retryError)), YOUTUBE_RETRY_MS);
    }

    async function pollYouTubeChat(sourceLabel, currentOptions) {
      if (!shouldRun || !currentOptions) {
        return;
      }

      const [items, continuation] = await fetchYouTubeChat(currentOptions);
      if (!shouldRun) return;
      currentOptions.continuation = continuation;
      if (!items.length) {
        return;
      }

      status(sourceLabel, "connected", `${currentOptions.liveId}: ${items.length} new`);
      for (const item of items) {
        message({
          platform: "youtube",
          channel: currentOptions.liveId,
          author: item.author?.name || "viewer",
          text: flattenYouTubeMessage(item.message),
          platformMessageId: item.id,
          platformAuthorId: item.author?.channelId,
          moderationContext: {
            liveId: currentOptions.liveId
          },
          parts: buildYouTubeMessageParts(item.message),
          color: item.superchat?.color || "#ff3d3d",
          badges: getYouTubeBadges(item)
        });
      }
    }
  }

  function createKickConnector(slug) {
    let socket;
    let reconnectTimer;
    let shouldRun = true;

    return {
      label: `Kick ${slug}`,
      async start() {
        shouldRun = true;
        let roomId;
        try {
          roomId = await fetchKickChatroomId(slug);
        } catch (error) {
          if (!shouldRun) return;
          status("Kick", "error", `${cleanError(error)}. Retrying in ${Math.round(KICK_RETRY_MS / 1000)}s.`);
          reconnectTimer = setTimeout(() => this.start().catch((retryError) => status("Kick", "error", cleanError(retryError))), KICK_RETRY_MS);
          return;
        }

        if (!shouldRun) return;
        status(`Kick ${slug}`, "connecting", `${slug} (${roomId})`);

        socket = new WebSocket(`wss://ws-us2.pusher.com/app/${KICK_PUSHER_KEY}?protocol=7&client=js&version=8.4.0&flash=false`);

        socket.on("open", () => {
          if (!shouldRun) return;
          socket.send(JSON.stringify({
            event: "pusher:subscribe",
            data: { auth: "", channel: `chatrooms.${roomId}.v2` }
          }));
        });

        socket.on("message", (raw) => {
          if (!shouldRun) return;
          const event = parseJson(raw.toString());
          if (!event) return;

          if (event.event === "pusher:connection_established") {
            status(`Kick ${slug}`, "connected", slug);
            return;
          }
          if (event.event === "pusher:ping") {
            socket.send(JSON.stringify({ event: "pusher:pong", data: {} }));
            return;
          }

          const data = parseJson(event.data);
          const body = parseKickMessage(data);
          if (!body) return;

          message({
            platform: "kick",
            channel: slug,
            author: body.author,
            text: body.text,
            platformMessageId: body.messageId,
            platformAuthorId: body.userId,
            moderationContext: {
              messageId: body.messageId
            },
            parts: body.parts,
            color: "#53fc18",
            badges: body.badges
          });
        });

        socket.on("close", () => {
          if (!shouldRun) return;
          status(`Kick ${slug}`, "disconnected", slug);
          if (shouldRun) {
            reconnectTimer = setTimeout(() => this.start().catch((error) => status("Kick", "error", cleanError(error))), 5000);
          }
        });

        socket.on("error", (error) => { if (shouldRun) status(`Kick ${slug}`, "error", cleanError(error)); });
      },
      async stop() {
        shouldRun = false;
        clearTimeout(reconnectTimer);
        socket?.close();
      }
    };
  }

  return { createTwitchConnector, createYouTubeConnector, createKickConnector };
}

module.exports = { createConnectors };
