const net = require("net");
const crypto = require("crypto");
const WebSocket = require("ws");

function createStreamControls({ getConfig, status, cleanError, parseJson }) {
  let obsSocket;
  let obsRequestId = 0;
  let obsIdentified = false;
  let obsConnecting;
  const obsPendingRequests = new Map();

  function getControlProviderLabel() {
    return getConfig().controlProvider === "streamlabs-desktop" ? "Streamlabs" : "OBS";
  }

  async function connectControlProvider() {
    if (getConfig().controlProvider === "streamlabs-desktop") {
      return connectStreamlabsDesktop();
    }
    return connectObs();
  }

  function disconnectControlProvider() {
    if (getConfig().controlProvider === "streamlabs-desktop") {
      status("Streamlabs", "disconnected", "Disconnected by user");
      return { connected: false };
    }
    disconnectObs();
    status("OBS", "disconnected", "Disconnected by user");
    return { connected: false };
  }

  async function connectObs() {
    if (obsConnecting) return obsConnecting;
    if (obsSocket?.readyState === WebSocket.OPEN && obsIdentified) return { connected: true };
    disconnectObs();
    status("OBS", "connecting", `${getConfig().obs.host}:${getConfig().obs.port}`);

    const socket = new WebSocket(`ws://${getConfig().obs.host}:${getConfig().obs.port}`);
    obsSocket = socket;
    obsIdentified = false;

    socket.on("message", (data) => { if (obsSocket === socket) handleObsMessage(socket, data); });
    socket.on("close", () => {
      if (obsSocket === socket) {
        obsSocket = undefined;
        obsIdentified = false;
        status("OBS", "disconnected", "OBS WebSocket closed");
      }
    });
    socket.on("error", (error) => { if (obsSocket === socket) status("OBS", "error", cleanError(error)); });

    const connecting = new Promise((resolve, reject) => {
      const timeout = setTimeout(() => finish(new Error("OBS connection timed out")), 8000);
      const onMessage = (data) => { if (parseJson(data.toString())?.op === 2) finish(); };
      const onClose = () => finish(new Error("OBS connection closed"));
      function finish(error) {
        clearTimeout(timeout);
        socket.off("message", onMessage);
        socket.off("close", onClose);
        socket.off("error", finish);
        if (error) { socket.close(); reject(error); }
        else resolve({ connected: true });
      }
      socket.on("message", onMessage);
      socket.once("close", onClose);
      socket.once("error", finish);
    });
    obsConnecting = connecting;
    try { return await connecting; } finally { if (obsConnecting === connecting) obsConnecting = undefined; }
  }

  function slobsCall(resource, method, args = []) {
    const request = JSON.stringify({
      jsonrpc: "2.0",
      id: Date.now(),
      method,
      params: { resource, args }
    }) + "\n";

    return new Promise((resolve, reject) => {
      const socket = net.createConnection("\\\\.\\pipe\\slobs");
      let buffer = "";
      const timer = setTimeout(() => {
        socket.destroy();
        reject(new Error("Timed out connecting to Streamlabs Desktop API"));
      }, 2500);

      socket.on("connect", () => socket.write(request));
      socket.on("data", (data) => {
        buffer += data.toString("utf8");
        const line = buffer.split("\n").find((item) => item.trim());
        if (!line) return;
        clearTimeout(timer);
        socket.end();
        try {
          const response = JSON.parse(line);
          if (response.error) {
            reject(new Error(response.error.message || JSON.stringify(response.error)));
            return;
          }
          resolve(response.result);
        } catch (error) {
          reject(error);
        }
      });
      socket.on("error", (error) => {
        clearTimeout(timer);
        reject(error);
      });
      socket.on("close", () => clearTimeout(timer));
    });
  }

  async function connectStreamlabsDesktop() {
    status("Streamlabs", "connecting", "Connecting to local desktop API");
    const activeScene = await slobsCall("ScenesService", "activeScene");
    status("Streamlabs", "connected", activeScene?.name || "Ready");
    return { connected: true };
  }

  async function discoverStreamlabsState() {
    const [activeScene, scenes, audioSources] = await Promise.all([
      slobsCall("ScenesService", "activeScene"),
      slobsCall("ScenesService", "getScenes"),
      slobsCall("AudioService", "getSourcesForCurrentScene")
    ]);

    return {
      currentScene: activeScene?.name || "",
      scenes: (scenes || []).map((scene) => ({ id: scene.id, name: scene.name })).filter((scene) => scene.id && scene.name),
      audioInputs: (audioSources || []).map((source) => ({
        id: source.id || source.sourceId || source.resourceId,
        resourceId: source.resourceId,
        name: source.name || source.sourceId || "Audio Source",
        muted: Boolean(source.muted)
      })).filter((source) => source.resourceId)
    };
  }

  async function discoverObsState() {
    const [currentScene, sceneList, inputList] = await Promise.all([
      obsRequest("GetCurrentProgramScene"),
      obsRequest("GetSceneList"),
      obsRequest("GetInputList")
    ]);

    const inputs = Array.isArray(inputList?.inputs) ? inputList.inputs : [];
    const normalizedInputs = inputs.map((input) => ({
      id: String(input.inputUuid || input.inputName || ""),
      name: String(input.inputName || ""),
      kind: String(input.inputKind || "")
    })).filter((input) => input.name);

    const audioInputs = normalizedInputs.filter((input) => /audio|wasapi|pulse|coreaudio|alsa|jack|ffmpeg|mic/i.test(input.kind || input.name));
    const audioStates = await Promise.all(audioInputs.map(async (input) => {
      try {
        const mute = await obsRequest("GetInputMute", { inputName: input.name });
        return { ...input, muted: Boolean(mute?.inputMuted) };
      } catch {
        return { ...input, muted: false };
      }
    }));

    return {
      currentScene: currentScene?.currentProgramSceneName || "",
      scenes: (sceneList?.scenes || []).map((scene) => ({
        id: String(scene.sceneUuid || scene.sceneIndex || scene.sceneName || ""),
        name: String(scene.sceneName || "")
      })).filter((scene) => scene.name),
      audioInputs: audioStates,
      videoInputs: normalizedInputs.filter((input) => /video|camera|capture|dshow|avfoundation|v4l2|vlc/i.test(input.kind || input.name))
    };
  }

  async function getControlProviderState() {
    if (getConfig().controlProvider === "streamlabs-desktop") {
      const state = await discoverStreamlabsState();
      return {
        provider: "streamlabs-desktop",
        currentScene: state.currentScene,
        scenes: state.scenes,
        audioInputs: state.audioInputs,
        videoInputs: []
      };
    }

    if (!obsSocket || obsSocket.readyState !== WebSocket.OPEN || !obsIdentified) {
      await connectObs();
    }

    const state = await discoverObsState();
    return {
      provider: "obs",
      currentScene: state.currentScene,
      scenes: state.scenes,
      audioInputs: state.audioInputs,
      videoInputs: state.videoInputs
    };
  }

  function disconnectObs() {
    for (const pending of obsPendingRequests.values()) {
      pending.reject(new Error("OBS disconnected"));
    }
    obsPendingRequests.clear();

    if (obsSocket && obsSocket.readyState < WebSocket.CLOSING) {
      obsSocket.close();
    }
    obsConnecting = undefined;
    obsSocket = undefined;
    obsIdentified = false;
  }

  function handleObsMessage(socket, data) {
    const message = parseJson(data.toString());
    if (!message) return;

    if (message.op === 0) {
      const identify = { rpcVersion: 1 };
      const auth = message.d?.authentication;
      if (auth?.salt && auth?.challenge) {
        identify.authentication = createObsAuthentication(getConfig().obs.password, auth.salt, auth.challenge);
      }
      socket.send(JSON.stringify({ op: 1, d: identify }));
      return;
    }

    if (message.op === 2) {
      obsIdentified = true;
      status("OBS", "connected", "OBS WebSocket ready");
      return;
    }

    if (message.op === 7) {
      const requestId = message.d?.requestId;
      const pending = obsPendingRequests.get(requestId);
      if (!pending) return;
      obsPendingRequests.delete(requestId);

      if (message.d?.requestStatus?.result) {
        pending.resolve(message.d?.responseData || {});
      } else {
        pending.reject(new Error(message.d?.requestStatus?.comment || "OBS request failed"));
      }
    }
  }

  function createObsAuthentication(password, salt, challenge) {
    const secret = crypto.createHash("sha256").update(`${password}${salt}`).digest("base64");
    return crypto.createHash("sha256").update(`${secret}${challenge}`).digest("base64");
  }

  async function obsRequest(requestType, requestData = {}) {
    if (!obsSocket || obsSocket.readyState !== WebSocket.OPEN || !obsIdentified) {
      throw new Error("OBS is not connected");
    }

    const requestId = `req-${++obsRequestId}`;
    const promise = new Promise((resolve, reject) => {
      obsPendingRequests.set(requestId, { resolve, reject });
      setTimeout(() => {
        if (obsPendingRequests.delete(requestId)) {
          reject(new Error(`${requestType} timed out`));
        }
      }, 8000);
    });

    obsSocket.send(JSON.stringify({ op: 6, d: { requestType, requestId, requestData } }));
    return promise;
  }

  async function runStreamDeckAction(action) {
    const deck = getConfig().streamDeck;
    if (getConfig().controlProvider === "streamlabs-desktop") {
      const streamlabsState = await discoverStreamlabsState();
      const actions = {
        switchScene: async () => {
          const sceneName = requireValue({ sceneName: deck.sceneName }, "Scene name").sceneName;
          const scene = streamlabsState.scenes.find((item) => item.name === sceneName) ||
            (await slobsCall("ScenesService", "getScenes")).find((item) => item.name === sceneName);
          if (!scene?.id) {
            throw new Error(`Streamlabs scene not found: ${sceneName}`);
          }
          await slobsCall("ScenesService", "makeSceneActive", [scene.id]);
          return { sceneName };
        },
        toggleMic: async () => {
          const inputName = requireValue({ inputName: deck.microphoneInput }, "Microphone input").inputName;
          const source = streamlabsState.audioInputs.find((item) => item.name === inputName || item.id === inputName || item.resourceId === inputName);
          if (!source?.resourceId) {
            throw new Error(`Streamlabs audio source not found: ${inputName}`);
          }
          await slobsCall(source.resourceId, "setMuted", [!source.muted]);
          return { inputName, muted: !source.muted };
        }
      };
      const handler = actions[action];
      if (!handler) {
        throw new Error("This deck action is not wired for Streamlabs Desktop yet");
      }
      const result = await handler();
      status("Streamlabs", "connected", `Ran ${action}`);
      return result;
    }

    const actions = {
      startStream: () => obsRequest("StartStream"),
      stopStream: () => obsRequest("StopStream"),
      startRecord: () => obsRequest("StartRecord"),
      stopRecord: () => obsRequest("StopRecord"),
      saveReplay: () => obsRequest("SaveReplayBuffer"),
      switchScene: () => obsRequest("SetCurrentProgramScene", requireValue({ sceneName: deck.sceneName }, "Scene name")),
      toggleMic: () => obsRequest("ToggleInputMute", requireValue({ inputName: deck.microphoneInput }, "Microphone input")),
      studioMode: () => obsRequest("ToggleStudioMode")
    };

    const handler = actions[action];
    if (!handler) {
      throw new Error(`Unknown stream deck action: ${action}`);
    }

    const result = await handler();
    status("OBS", "connected", `Ran ${action}`);
    return result;
  }

  async function setProviderScene(sceneName) {
    const targetName = String(sceneName || "").trim();
    if (!targetName) {
      throw new Error("Scene name is required");
    }

    if (getConfig().controlProvider === "streamlabs-desktop") {
      const scenes = await slobsCall("ScenesService", "getScenes");
      const scene = (scenes || []).find((item) => item.name === targetName);
      if (!scene?.id) {
        throw new Error(`Streamlabs scene not found: ${targetName}`);
      }
      await slobsCall("ScenesService", "makeSceneActive", [scene.id]);
      status("Streamlabs", "connected", `Scene: ${targetName}`);
      return { sceneName: targetName };
    }

    await obsRequest("SetCurrentProgramScene", { sceneName: targetName });
    status("OBS", "connected", `Scene: ${targetName}`);
    return { sceneName: targetName };
  }

  async function toggleProviderAudio(inputName) {
    const targetName = String(inputName || "").trim();
    if (!targetName) {
      throw new Error("Audio input name is required");
    }

    if (getConfig().controlProvider === "streamlabs-desktop") {
      const state = await discoverStreamlabsState();
      const source = state.audioInputs.find((item) => item.name === targetName || item.id === targetName || item.resourceId === targetName);
      if (!source?.resourceId) {
        throw new Error(`Streamlabs audio source not found: ${targetName}`);
      }
      await slobsCall(source.resourceId, "setMuted", [!source.muted]);
      status("Streamlabs", "connected", `${!source.muted ? "Muted" : "Unmuted"} ${targetName}`);
      return { inputName: targetName, muted: !source.muted };
    }

    const mute = await obsRequest("GetInputMute", { inputName: targetName });
    const nextMuted = !Boolean(mute?.inputMuted);
    await obsRequest("SetInputMute", { inputName: targetName, inputMuted: nextMuted });
    status("OBS", "connected", `${nextMuted ? "Muted" : "Unmuted"} ${targetName}`);
    return { inputName: targetName, muted: nextMuted };
  }

  function requireValue(value, label) {
    const key = Object.keys(value)[0];
    if (!String(value[key] || "").trim()) {
      throw new Error(`${label} is required`);
    }
    return value;
  }

  return { getControlProviderLabel, connectControlProvider, disconnectControlProvider, disconnectObs, getControlProviderState, runStreamDeckAction, setProviderScene, toggleProviderAudio };
}

module.exports = { createStreamControls };
