const axios = require("axios");
const crypto = require("crypto");

function createOAuthClient({ getOAuthRedirectUri, getOAuthScopes }) {
  function buildOAuthAuthorizeUrl(platform, account, state, codeChallenge) {
    const redirectUri = getOAuthRedirectUri(platform);
    const scopes = getOAuthScopes(platform);
    const params = new URLSearchParams();
    params.set("response_type", "code");
    params.set("client_id", account.clientId);
    params.set("redirect_uri", redirectUri);
    params.set("state", state);

    if (platform === "twitch") {
      params.set("scope", scopes.join(" "));
      return `https://id.twitch.tv/oauth2/authorize?${params.toString()}`;
    }

    if (platform === "youtube") {
      params.set("scope", scopes.join(" "));
      params.set("access_type", "offline");
      params.set("prompt", "consent");
      params.set("code_challenge", codeChallenge);
      params.set("code_challenge_method", "S256");
      return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
    }

    if (platform === "kick") {
      params.set("redirect_uri", redirectUri);
      params.set("scope", scopes.join(" "));
      params.set("code_challenge", codeChallenge);
      params.set("code_challenge_method", "S256");
      return `https://id.kick.com/oauth/authorize?${params.toString()}`;
    }

    throw new Error(`Unsupported OAuth platform: ${platform}`);
  }

  function createPkcePair() {
    const verifier = crypto.randomBytes(48).toString("base64url");
    const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
    return { verifier, challenge };
  }

  async function exchangeOAuthCode(platform, account, code, codeVerifier) {
    const redirectUri = getOAuthRedirectUri(platform);
    const body = new URLSearchParams();
    body.set("grant_type", "authorization_code");
    body.set("client_id", account.clientId);
    body.set("client_secret", account.clientSecret);
    body.set("redirect_uri", redirectUri);
    body.set("code", code);
    if (platform !== "twitch") {
      body.set("code_verifier", codeVerifier);
    }

    const url = platform === "twitch"
      ? "https://id.twitch.tv/oauth2/token"
      : platform === "youtube"
        ? "https://oauth2.googleapis.com/token"
        : "https://id.kick.com/oauth/token";

    const response = await axios.post(url, body.toString(), {
      timeout: 15000,
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        "accept": "application/json"
      }
    });
    return response.data;
  }

  async function fetchOAuthProfile(platform, accessToken) {
    if (platform === "twitch") {
      const response = await axios.get("https://id.twitch.tv/oauth2/validate", {
        timeout: 15000,
        headers: { Authorization: `OAuth ${accessToken}` }
      });
      return {
        login: response.data.login,
        displayName: response.data.login,
        userId: String(response.data.user_id || ""),
        scopes: Array.isArray(response.data.scopes) ? response.data.scopes : []
      };
    }

    if (platform === "youtube") {
      const response = await axios.get("https://www.googleapis.com/oauth2/v2/userinfo", {
        timeout: 15000,
        headers: { Authorization: `Bearer ${accessToken}` }
      });
      return {
        login: response.data.email || response.data.name || "",
        displayName: response.data.name || response.data.email || "",
        email: response.data.email || "",
        userId: String(response.data.id || ""),
        scopes: getOAuthScopes(platform)
      };
    }

    if (platform === "kick") {
      const [userResponse, introspectResponse] = await Promise.all([
        axios.get("https://api.kick.com/public/v1/users", {
          timeout: 15000,
          headers: { Authorization: `Bearer ${accessToken}` }
        }),
        axios.post("https://api.kick.com/public/v1/token/introspect", undefined, {
          timeout: 15000,
          headers: { Authorization: `Bearer ${accessToken}` }
        })
      ]);
      const user = userResponse.data?.data?.[0] || {};
      return {
        login: user.name || user.email || "",
        displayName: user.name || user.email || "",
        email: user.email || "",
        userId: String(user.user_id || ""),
        scopes: String(introspectResponse.data?.data?.scope || "").split(/\s+/).filter(Boolean)
      };
    }

    throw new Error(`Unsupported OAuth platform: ${platform}`);
  }

  return { buildOAuthAuthorizeUrl, createPkcePair, exchangeOAuthCode, fetchOAuthProfile };
}

module.exports = { createOAuthClient };
