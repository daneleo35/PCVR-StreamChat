const fs = require("fs");

const SECRET_PREFIX = "encrypted:v1:";

function transformSecrets(config, transform) {
  const copy = structuredClone(config);
  for (const account of Object.values(copy.oauth || {})) {
    for (const key of ["clientSecret", "accessToken", "refreshToken"]) {
      if (account[key]) account[key] = transform(account[key]);
    }
  }
  if (copy.obs?.password) copy.obs.password = transform(copy.obs.password);
  if (copy.moderation?.twitchOAuthToken) copy.moderation.twitchOAuthToken = transform(copy.moderation.twitchOAuthToken);
  return copy;
}

function decodeConfig(config, safeStorage) {
  return transformSecrets(config, (value) => {
    if (!String(value).startsWith(SECRET_PREFIX)) return value;
    return safeStorage.decryptString(Buffer.from(value.slice(SECRET_PREFIX.length), "base64"));
  });
}

function writeConfig(file, config, safeStorage) {
  const encoded = transformSecrets(config, (value) => {
    if (!safeStorage.isEncryptionAvailable()) throw new Error("Windows credential encryption is unavailable");
    return SECRET_PREFIX + safeStorage.encryptString(value).toString("base64");
  });
  const temporary = `${file}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(encoded, null, 2));
  fs.renameSync(temporary, file);
}

module.exports = { decodeConfig, writeConfig };
