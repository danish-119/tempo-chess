// End-to-end check of accounts, guests and saved data against a running local API (npm run dev).
// Usage: node scripts/smoke.mjs
import { testPlayer } from "./test-player.mjs";

const API = process.env.API ?? "http://localhost:8787";
const O = { Origin: process.env.ORIGIN ?? "http://localhost:3000" };
let ok = 0, bad = 0;
const check = (label, got, want) => { const pass = got === want; pass ? ok++ : bad++; console.log(pass ? "ok  " : "FAIL", label, pass ? "" : `got ${got}, want ${want}`); };
async function req(path, { cookie, method = "GET", body } = {}) {
  const r = await fetch(API + path, { method, headers: { ...O, ...(cookie ? { Cookie: cookie } : {}), ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch {}
  return { status: r.status, json, setCookie: r.headers.getSetCookie?.() ?? [], type: r.headers.get("content-type") };
}
for (let i = 0; i < 40; i++) { try { if ((await fetch(API + "/health")).ok) break; } catch {} await new Promise((r) => setTimeout(r, 1000)); }

check("bad nickname refused", (await req("/api/auth/sign-in/anonymous", { method: "POST", body: { name: "!" } })).status, 400);
const g = await req("/api/auth/sign-in/anonymous", { method: "POST", body: { name: "Lucky  Star", avatar: { style: "thumbs", seed: "abc123" } } });
check("guest sign-in", g.status, 200);
const gc = g.setCookie.map((c) => c.split(";")[0]).join("; ");
const gs = await req("/api/auth/get-session", { cookie: gc });
check("guest is anonymous", gs.json?.user?.isAnonymous, true);
check("guest name tidied", gs.json?.user?.name, "Lucky Star");
check("guest has a picture", gs.json?.user?.image?.startsWith("https://api.dicebear.com/9.x/thumbs/png?seed=abc123"), true);
check("guest has a Tempo ID", /^[A-Z2-9]{7}$/.test(gs.json?.user?.tag ?? ""), true);
check("guest picture served", (await req(`/api/avatar/${gs.json.user.id}`)).type, "image/png");
check("picker picture served", (await req(`/api/avatar/guest/avataaars/x1`)).type, "image/png");
check("unknown style refused", (await req(`/api/avatar/guest/evil/x1`)).status, 404);
check("guest saves data", (await req("/api/v1/docs/basics", { cookie: gc, method: "PUT", body: { data: { done: ["goal"] }, baseVersion: 0 } })).status, 200);
const gme = await req("/api/v1/me", { cookie: gc });
check("guest me says guest", gme.json?.guest, true);
const silent = await req("/api/auth/sign-in/anonymous", { method: "POST", body: {} });
const sc = silent.setCookie.map((c) => c.split(";")[0]).join("; ");
check("a first save makes a quiet guest called Guest", (await req("/api/v1/me", { cookie: sc })).json?.name, "Guest");
check("guest picks a picture later", (await req("/api/auth/update-user", { cookie: sc, method: "POST", body: { name: "Mia", image: "https://api.dicebear.com/9.x/open-peeps/png?seed=ab12" } })).status, 200);
check("only offered pictures", (await req("/api/auth/update-user", { cookie: sc, method: "POST", body: { image: "https://evil.example/x.png" } })).status, 400);
const made = await req("/api/v1/online", { cookie: gc, method: "POST", body: { tc: "5+0", color: "random" } });
check("guest creates a game", made.status, 201);

const anna = await testPlayer("Anna");
const ac = `${anna.cookie.name}=${anna.cookie.value}`;
const me = await req("/api/v1/me", { cookie: ac });
check("account me has tag", me.json?.tag, anna.tag);
check("account joins guest's game", (await req(`/api/v1/online/${made.json.code}/join`, { cookie: ac, method: "POST" })).status, 200);
const info = await req(`/api/online/${made.json.code}`);
check("game shows guest flag and ID", [info.json?.players?.w, info.json?.players?.b].some((p) => p?.guest && p.tag === gs.json.user.tag && p.name === "Lucky Star"), true);
check("game shows account tag", [info.json?.players?.w, info.json?.players?.b].some((p) => p?.tag === anna.tag), true);
check("rename refused when bad", (await req("/api/auth/update-user", { cookie: ac, method: "POST", body: { name: "<script>" } })).status, 400);
check("rename works", (await req("/api/auth/update-user", { cookie: ac, method: "POST", body: { name: "Anna K" } })).status, 200);
check("tag cannot be changed", (await req("/api/auth/update-user", { cookie: ac, method: "POST", body: { tag: "AAAAAAA" } })).status === 200 ? (await req("/api/v1/me", { cookie: ac })).json?.tag : anna.tag, anna.tag);
check("password sign-up gone", (await req("/api/auth/sign-up/email", { method: "POST", body: { email: "a@b.co", password: "xxxxxxxxx", name: "a" } })).status, 400);
check("username plugin gone", (await req("/api/auth/is-username-available", { method: "POST", body: { username: "abc" } })).status, 404);

// Saved data (accounts only), with versions so two devices cannot overwrite each other.
check("save settings (new)", (await req("/api/v1/docs/settings", { cookie: ac, method: "PUT", body: { data: { theme: "dark" }, baseVersion: 0 } })).status, 200);
check("save settings (v1)", (await req("/api/v1/docs/settings", { cookie: ac, method: "PUT", body: { data: { theme: "light" }, baseVersion: 1 } })).status, 200);
const stale = await req("/api/v1/docs/settings", { cookie: ac, method: "PUT", body: { data: { theme: "blue" }, baseVersion: 1 } });
check("stale save is a conflict", stale.status, 409);
check("the conflict returns the current copy", JSON.stringify(stale.json).includes('"theme":"light"'), true);
check("unknown record refused", (await req("/api/v1/docs/secrets", { cookie: ac })).status, 400);
check("save a game", (await req("/api/v1/games/g1", { cookie: ac, method: "PUT", body: { game: { id: "g1", pgn: "1. e4 e5", savedAt: 1700000000000 } } })).status, 200);
check("the game is listed", JSON.stringify((await req("/api/v1/games", { cookie: ac })).json).includes('"id":"g1"'), true);
check("mismatched game id refused", (await req("/api/v1/games/g2", { cookie: ac, method: "PUT", body: { game: { id: "g9" } } })).status, 400);
check("save a review", (await req("/api/v1/reviews/g1", { cookie: ac, method: "PUT", body: { review: { gameId: "g1", accuracy: 90 } } })).status, 200);
check("delete the game", (await req("/api/v1/games/g1", { cookie: ac, method: "DELETE" })).status, 204);
check("its review went with it", (await req("/api/v1/reviews/g1", { cookie: ac })).json?.review, null);
const evil = await fetch(API + "/api/v1/docs/settings", { method: "OPTIONS", headers: { Origin: "https://evil.example", "Access-Control-Request-Method": "PUT" } });
check("other sites get no CORS", evil.headers.get("access-control-allow-origin"), null);
const forged = (origin) => fetch(API + "/api/v1/docs/settings", { method: "PUT", headers: { Cookie: ac, "Content-Type": "application/json", ...(origin ? { Origin: origin } : {}) }, body: JSON.stringify({ data: {}, baseVersion: 2 }) });
check("a change from another site is refused", (await forged("https://evil.example")).status, 403);
check("a change with no Origin is refused", (await forged(null)).status, 403);
// The Mistake Library: positions from the player's own games, their moves checked, private to them.
const ITALIAN = "r1bqkb1r/pppp1ppp/2n2n2/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4";
const m1 = { gameId: "g2", ply: 7, fen: ITALIAN, played: "f3g5", alternatives: [["e1g1", "f8c5"]], punishment: ["d7d5", "e4d5", "c6a5"], classification: "mistake", game: { white: "Anna", black: "Bo", date: "2026.11.02", result: "0-1" } };
check("a mistake needs a saved game", (await req("/api/v1/mistakes/M1abcdef", { cookie: ac, method: "PUT", body: m1 })).status, 404);
check("save a game for mistakes", (await req("/api/v1/games/g2", { cookie: ac, method: "PUT", body: { game: { id: "g2", pgn: "1. e4 e5" } } })).status, 200);
const saved = await req("/api/v1/mistakes/M1abcdef", { cookie: ac, method: "PUT", body: m1 });
check("save a mistake", saved.status, 200);
check("the server works out SAN", saved.json?.mistake?.played?.san + " " + saved.json?.mistake?.alternatives?.[0]?.map((m) => m.san).join(" "), "Ng5 O-O Bc5");
check("the punishment line is kept", saved.json?.mistake?.punishment?.map((m) => m.san).join(" "), "d5 exd5 Na5");
check("side and move number", `${saved.json?.mistake?.side}${saved.json?.mistake?.moveNumber}`, "w4");
check("an illegal better move is refused", (await req("/api/v1/mistakes/M2abcdef", { cookie: ac, method: "PUT", body: { ...m1, ply: 9, alternatives: [["e1g1", "e1e3"]] } })).status, 400);
check("the same position twice is refused", (await req("/api/v1/mistakes/M2abcdef", { cookie: ac, method: "PUT", body: m1 })).status, 409);
check("a mistake cannot move to another position", (await req("/api/v1/mistakes/M1abcdef", { cookie: ac, method: "PUT", body: { ...m1, ply: 9 } })).status, 400);
const edited = await req("/api/v1/mistakes/M1abcdef", { cookie: ac, method: "PUT", body: { ...m1, classification: "miss", alternatives: [["e1g1"], ["d2d3"]], punishment: [] } });
check("edit a mistake", edited.json?.mistake?.classification + " " + edited.json?.mistake?.alternatives?.length + " " + edited.json?.mistake?.punishment?.length, "miss 2 0");
check("editing keeps the date saved", edited.json?.mistake?.createdAt, saved.json?.mistake?.createdAt);
check("record a revision", (await req("/api/v1/mistakes/M1abcdef/revisions/R1abcdef", { cookie: ac, method: "PUT", body: { result: "partial" } })).status, 200);
check("a retried revision is kept once", (await req("/api/v1/mistakes/M1abcdef/revisions/R1abcdef", { cookie: ac, method: "PUT", body: { result: "partial" } })).status, 200);
check("bad recall result refused", (await req("/api/v1/mistakes/M1abcdef/revisions/R2abcdef", { cookie: ac, method: "PUT", body: { result: "great" } })).status, 400);
let listed = (await req("/api/v1/mistakes", { cookie: ac })).json?.mistakes ?? [];
check("the mistake is listed with one revision", `${listed.length}:${listed[0]?.revisions?.length}:${listed[0]?.revisions?.[0]?.result}`, "1:1:partial");
const bo = await testPlayer("Bo");
const bc = `${bo.cookie.name}=${bo.cookie.value}`;
check("another player sees none of them", (await req("/api/v1/mistakes", { cookie: bc })).json?.mistakes?.length, 0);
check("another player cannot record a revision", (await req("/api/v1/mistakes/M1abcdef/revisions/R3abcdef", { cookie: bc, method: "PUT", body: { result: "forgot" } })).status, 404);
check("another player cannot change it", (await req("/api/v1/mistakes/M1abcdef", { cookie: bc, method: "PUT", body: m1 })).status, 404);
await req("/api/v1/mistakes/M1abcdef", { cookie: bc, method: "DELETE" });
check("another player cannot delete it", (await req("/api/v1/mistakes", { cookie: ac })).json?.mistakes?.length, 1);
check("mistakes need a session", (await req("/api/v1/mistakes")).status, 401);
check("delete the game", (await req("/api/v1/games/g2", { cookie: ac, method: "DELETE" })).status, 204);
listed = (await req("/api/v1/mistakes", { cookie: ac })).json?.mistakes ?? [];
check("the mistake outlives its game, with the game's names", `${listed.length}:${listed[0]?.game?.white}`, "1:Anna");
check("delete the mistake", (await req("/api/v1/mistakes/M1abcdef", { cookie: ac, method: "DELETE" })).status, 204);
check("the library is empty", (await req("/api/v1/mistakes", { cookie: ac })).json?.mistakes?.length, 0);
check("sign out", (await req("/api/auth/sign-out", { cookie: ac, method: "POST", body: {} })).status, 200);
check("signed out", (await req("/api/v1/me", { cookie: ac })).status, 401);

console.log(`\n${ok} passed, ${bad} failed`);
process.exit(bad ? 1 : 0);
