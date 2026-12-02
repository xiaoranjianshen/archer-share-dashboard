import { fetchEncryptedSnapshot } from "./store.js";

window.archerRefreshInterval = 120_000;
let latest = null;
let fetchedAt = 0;
let nextAttempt = 0;

window.archerSnapshotReader = async (key, signal) => {
  const now = Date.now();
  if (latest?.key === key && now - fetchedAt < 75_000) {
    return Response.json(latest.data);
  }
  if (now < nextAttempt) return new Response(null, {status: 429});
  try {
    const data = await fetchEncryptedSnapshot({
      owner: "xiaoranjianshen", repo: "archer-share-dashboard", ref: "snapshot-data", key, signal,
    });
    const age = Date.now() - Date.parse(data.as_of);
    if (!Number.isFinite(age) || age > 12 * 60_000) {
      data.live = false;
      data.state = "上次快照";
    }
    latest = {key, data};
    fetchedAt = now;
    return Response.json(data);
  } catch (error) {
    if (error.code === "auth") return new Response(null, {status: 401});
    if (error.code === "rate-limit") {
      nextAttempt = Math.max(Date.now() + 120_000, error.retryAt ?? 0);
    }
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
await import("./app.js");
