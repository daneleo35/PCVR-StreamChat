const TOKEN_URLS = {
  twitch: "https://id.twitch.tv/oauth2/token",
  youtube: "https://oauth2.googleapis.com/token",
  kick: "https://id.kick.com/oauth/token"
};

function createOAuthRenewal({ getAccount, updateAccount, post, now = Date.now }) {
  const pending = new Map();
  return async function renew(platform, force = false) {
    const account = getAccount(platform);
    if (!account.accessToken || !account.refreshToken || !account.clientId || !account.clientSecret) return account;
    if (!force && (!account.expiresAt || now() < account.expiresAt - 60_000)) return account;
    if (pending.has(platform)) return pending.get(platform);
    const operation = (async () => {
      const body = new URLSearchParams({ grant_type: "refresh_token", refresh_token: account.refreshToken, client_id: account.clientId, client_secret: account.clientSecret });
      const { data } = await post(TOKEN_URLS[platform], body.toString(), {
        headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" }, timeout: 15000
      });
      if (!data?.access_token) throw new Error("Token renewal returned no access token");
      const current = getAccount(platform);
      if (["clientId", "clientSecret", "accessToken", "refreshToken"].some((key) => current[key] !== account[key])) return current;
      return updateAccount(platform, {
        accessToken: data.access_token,
        refreshToken: data.refresh_token || account.refreshToken,
        expiresAt: Number(data.expires_in) > 0 ? now() + Number(data.expires_in) * 1000 : 0
      });
    })();
    pending.set(platform, operation);
    try { return await operation; } finally { pending.delete(platform); }
  };
}

module.exports = { createOAuthRenewal };
