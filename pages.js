import { fetchEncryptedSnapshot } from "./store.js?v=2";

window.archerRefreshInterval = 120_000;
const rawUrl = "https://raw.githubusercontent.com/xiaoranjianshen/archer-share-dashboard/refs/heads/snapshot-data/snapshot.json";
const mirrorUrl = new URL("./snapshot.json", import.meta.url);
let latest = null;
let fetchedAt = 0;

async function readSnapshot(key, signal) {
  const mirror = fetchEncryptedSnapshot({url: mirrorUrl, key, signal})
    .then(data => ({data}), error => ({error}));
  const remote = new AbortController();
  const cancel = () => remote.abort();
  signal.addEventListener("abort", cancel, {once: true});
  if (signal.aborted) cancel();
  const timer = setTimeout(cancel, 3_500);
  try {
    // The URL changes at the publishing interval so long CDN caches do not pin the same copy.
    const url = new URL(rawUrl);
    url.searchParams.set("slot", Math.floor(Date.now() / 120_000));
    return await fetchEncryptedSnapshot({url, key, signal: remote.signal});
  } catch (error) {
    if (error.code === "auth") throw error;
    const backup = await mirror;
    if (backup.data) return backup.data;
    throw backup.error;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", cancel);
  }
}

const result = data => ({ok: true, json: async () => data});

window.archerSnapshotReader = async (key, signal) => {
  const now = Date.now();
  if (latest?.key === key && now - fetchedAt < 75_000) {
    return result(latest.data);
  }
  try {
    const data = await readSnapshot(key, signal);
    const age = Date.now() - Date.parse(data.as_of);
    if (!Number.isFinite(age) || age > 4 * 60_000) {
      data.live = false;
      data.state = "上次快照";
    }
    latest = {key, data};
    fetchedAt = now;
    return result(data);
  } catch (error) {
    if (error.code === "auth") return {ok: false, status: 401};
    throw error;
  }
};

const form = document.createElement("form");
form.className = "share-access";
form.innerHTML = '<label for="share-code">有查看码时，可以在这里输入</label>' +
  '<input type="password" id="share-code" required minlength="43" maxlength="43" pattern="[A-Za-z0-9_-]{43}" autocomplete="off">' +
  '<button type="submit">打开看板</button>';
document.querySelector(".intro").after(form);
const code = form.querySelector("input");
const setFormVisibility = () => {
  form.hidden = /^[A-Za-z0-9_-]{43}$/.test(location.hash.slice(1));
};
form.addEventListener("submit", (event) => {
  event.preventDefault();
  const value = code.value.trim();
  if (/^[A-Za-z0-9_-]{43}$/.test(value)) {
    location.hash = value;
    form.reset();
  }
});
window.addEventListener("hashchange", setFormVisibility);
setFormVisibility();
await import("./app.js?v=2");
