function donationMessage(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("Expected a donation object");
  const author = String(input.author || "").trim().slice(0, 100);
  const amount = String(input.amount ?? "").trim().slice(0, 60);
  if (!author || !amount) throw new Error("Donation author and amount are required");
  const platform = ["twitch", "youtube", "kick"].includes(input.platform) ? input.platform : "other";
  return {
    platform,
    channel: String(input.channel || "Donations").slice(0, 100),
    author,
    text: String(input.message || "").slice(0, 1000),
    support: { kind: "Donation", amount },
    platformMessageId: input.id ? `donation:${String(input.id).slice(0, 150)}` : undefined,
    badges: [],
    readOnly: true
  };
}

async function receiveDonation(request, response, emitMessage) {
  const reply = (code, body) => {
    response.writeHead(code, { "Content-Type": "application/json" });
    response.end(JSON.stringify(body));
  };
  if (request.method !== "POST") return reply(405, { error: "Use POST" });
  if (request.headers.origin || !/^127\.0\.0\.1(?::\d+)?$/.test(request.headers.host || "") || !/^application\/json(?:\s*;|$)/i.test(request.headers["content-type"] || "")) {
    return reply(403, { error: "Local JSON requests only" });
  }
  let body = "";
  try {
    for await (const chunk of request) {
      body += chunk.toString();
      if (Buffer.byteLength(body) > 16384) return reply(413, { error: "Donation payload too large" });
    }
    emitMessage(donationMessage(JSON.parse(body)));
    return reply(202, { accepted: true });
  } catch (error) {
    return reply(400, { error: "Invalid donation payload" });
  }
}

module.exports = { donationMessage, receiveDonation };
