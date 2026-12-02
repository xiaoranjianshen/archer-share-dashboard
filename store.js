const keyPattern = /^[A-Za-z0-9_-]{43}$/;
const base64urlPattern = /^[A-Za-z0-9_-]+$/;
const decoder = new TextDecoder("utf-8", {fatal: true});
const maxContentsLength = 100_000;

export class SnapshotStoreError extends Error {
  constructor(code, status = null, retryAt = null) {
    super(code);
    this.name = "SnapshotStoreError";
    this.code = code;
    this.status = status;
    this.retryAt = retryAt;
  }
}

function decodeBase64(value) {
  return Uint8Array.from(atob(value), char => char.charCodeAt(0));
}

function decodeBase64Url(value) {
  if (typeof value !== "string" || !base64urlPattern.test(value)) {
    throw new TypeError("Invalid base64url");
  }
  return decodeBase64(value.replace(/-/g, "+").replace(/_/g, "/"));
}

function contentsUrl(owner, repo, path, ref) {
  const parts = [owner, repo, ...path.split("/")];
  if (parts.some(part => !part || part === "." || part === "..")) {
    throw new SnapshotStoreError("configuration");
  }
  const [account, repository, ...segments] = parts.map(encodeURIComponent);
  const url = new URL(`https://api.github.com/repos/${account}/${repository}/contents/${segments.join("/")}`);
  if (ref) url.searchParams.set("ref", ref);
  return url;
}

function rateLimitRetryAt(headers) {
  const now = Date.now();
  const retry = headers.get("retry-after");
  const delay = retry && /^\d+$/.test(retry) ? Number(retry) * 1_000 : Date.parse(retry) - now;
  const reset = Number(headers.get("x-ratelimit-reset")) * 1_000;
  return Math.max(now + 60_000, Number.isFinite(delay) ? now + delay : 0, reset || 0);
}

function httpError(response) {
  const {status, headers} = response;
  if (status === 429 || (status === 403 &&
    (headers.get("x-ratelimit-remaining") === "0" || headers.has("retry-after")))) {
    return new SnapshotStoreError("rate-limit", status, rateLimitRetryAt(headers));
  }
  if (status === 404) return new SnapshotStoreError("not-found", status);
  return new SnapshotStoreError("http", status);
}

function unpack(content) {
  if (content.type !== "file" || content.encoding !== "base64" ||
    typeof content.content !== "string" || content.content.length > maxContentsLength) {
    throw new TypeError("Invalid GitHub content");
  }
  const envelope = JSON.parse(decoder.decode(decodeBase64(content.content)));
  if (envelope?.v !== 1) throw new TypeError("Unsupported snapshot version");
  const iv = decodeBase64Url(envelope.iv);
  const ciphertext = decodeBase64Url(envelope.ciphertext);
  if (iv.byteLength !== 12 || ciphertext.byteLength < 17) throw new TypeError("Invalid snapshot envelope");
  return {iv, ciphertext};
}

/** Read the public encrypted file, then decrypt privately on the viewer's device. */
export async function fetchEncryptedSnapshot({owner, repo, path = "snapshot.json", ref, key, signal}) {
  if (typeof key !== "string" || !keyPattern.test(key)) throw new SnapshotStoreError("auth", 401);
  const crypto = globalThis.crypto?.subtle;
  if (!crypto) throw new SnapshotStoreError("secure-context");
  const url = contentsUrl(owner, repo, path, ref);
  let response;
  try {
    response = await fetch(url, {
      headers: {Accept: "application/vnd.github+json"},
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
      referrerPolicy: "no-referrer",
      signal,
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new SnapshotStoreError("network");
  }
  if (!response.ok) throw httpError(response);

  let packet;
  try {
    packet = unpack(await response.json());
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new SnapshotStoreError("invalid-data");
  }
  const secret = await crypto.importKey("raw", decodeBase64Url(key), "AES-GCM", false, ["decrypt"]);
  let plain;
  try {
    plain = await crypto.decrypt({name: "AES-GCM", iv: packet.iv, tagLength: 128}, secret, packet.ciphertext);
  } catch {
    throw new SnapshotStoreError("auth", 401);
  }
  try {
    const snapshot = JSON.parse(decoder.decode(plain));
    if (!snapshot || !Number.isFinite(Date.parse(snapshot.as_of)) || !Array.isArray(snapshot.positions)) {
      throw new TypeError("Invalid snapshot");
    }
    return snapshot;
  } catch {
    throw new SnapshotStoreError("invalid-data");
  }
}
