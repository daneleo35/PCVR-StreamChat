const samples = [
  { platform: "twitch", author: "DemoViewer", text: "That was a great round!" },
  { platform: "youtube", author: "DemoAlex", text: "The VR view looks amazing." },
  { platform: "kick", author: "DemoSam", text: "Let's go!" },
  { platform: "twitch", author: "DemoMia", text: "Keep it up!", support: { kind: "Bits", amount: "100 Bits" } },
  { platform: "youtube", author: "DemoJamie", text: "Thanks for the stream!", support: { kind: "Super Chat", amount: "£5.00" } },
  { platform: "kick", author: "DemoRiley", text: "Enjoy the next game.", support: { kind: "Donation", amount: "$10.00" } },
  { platform: "youtube", author: "DemoChris", text: "What headset are you using?" },
  { platform: "twitch", author: "DemoTaylor", text: "Chat is looking good." },
  { platform: "kick", author: "DemoJordan", text: "Hello everyone!" },
  { platform: "other", author: "DemoSupporter", text: "Love the content!", support: { kind: "Donation", amount: "€3.00" } }
];

function createDemoChat({ message, onStop }) {
  let timer;
  let index = 0;
  function next() {
    const sample = samples[index++ % samples.length];
    message({ ...sample, channel: "Demo", demo: true, readOnly: true, badges: ["Demo"] });
  }
  return {
    get active() { return Boolean(timer); },
    start() {
      if (timer) return;
      index = 0;
      for (let i = 0; i < 6; i++) next();
      timer = setInterval(next, 2200);
    },
    stop() {
      if (!timer) return;
      clearInterval(timer);
      timer = undefined;
      onStop();
    }
  };
}

module.exports = { createDemoChat };
