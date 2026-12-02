const keyPattern = /^[A-Za-z0-9_-]{43}$/;
const base64urlPattern = /^[A-Za-z0-9_-]+$/;
const decoder = new TextDecoder("utf-8", {fatal: true});
const maxContentsLength = 100_000;

export class SnapshotStoreError extends Error {
  constructor(code, status = null) {
    super(code);
    this.name = "SnapshotStoreError";
    this.code = code;
    this.status = status;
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

function unpack(text) {
  if (text.length > maxContentsLength) throw new TypeError("Snapshot is too large");
  const envelope = JSON.parse(text);
  if (envelope?.v !== 1) throw new TypeError("Unsupported snapshot version");
  const iv = decodeBase64Url(envelope.iv);
  const ciphertext = decodeBase64Url(envelope.ciphertext);
  if (iv.byteLength !== 12 || ciphertext.byteLength < 17) throw new TypeError("Invalid snapshot envelope");
  return {iv, ciphertext};
}

/** Read the public encrypted file, then decrypt privately on the viewer's device. */
export async function fetchEncryptedSnapshot({url, key, signal}) {
  if (typeof key !== "string" || !keyPattern.test(key)) throw new SnapshotStoreError("auth", 401);
  const crypto = globalThis.crypto?.subtle;
  if (!crypto) throw new SnapshotStoreError("secure-context");
  let response;
  try {
    response = await fetch(url, {
      cache: "no-cache",
      credentials: "omit",
      redirect: "error",
      referrerPolicy: "no-referrer",
      signal,
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new SnapshotStoreError("network");
  }
  if (!response.ok) throw new SnapshotStoreError("http", response.status);

  let packet;
  try {
    packet = unpack(await response.text());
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
