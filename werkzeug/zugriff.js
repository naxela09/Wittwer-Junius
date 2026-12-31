// Zugriff auf die Stammbaum-Daten von der Kommandozeile (für Claude, nur auf Wunsch).
//   node werkzeug/zugriff.js lesen <ordner>            alle Daten in einen neuen Ordner holen
//   node werkzeug/zugriff.js schreiben <ordner>        nur zeigen, was sich ändern würde
//   node werkzeug/zugriff.js schreiben <ordner> --ja   Sicherung machen, dann speichern
//   node werkzeug/zugriff.js pruefen                   nur testen, ob der Code stimmt
// Der Code steht in der Datei .wittwer-junius-code.txt im Benutzerordner, nie im Projekt.
const fs = require("fs"), path = require("path"), os = require("os");
const projekt = path.join(__dirname, "..");
global.window = {};
(0, eval)(fs.readFileSync(path.join(projekt, "config.js"), "utf8"));
const { SUPABASE_URL: URL_, SUPABASE_ANON_KEY: KEY, BEARBEITER_EMAIL: EMAIL } = window;
const CODE_DATEI = path.join(os.homedir(), ".wittwer-junius-code.txt");

async function anfrage(pfad, { token, method = "GET", body, headers = {} } = {}) {
  const r = await fetch(URL_ + pfad, {
    method,
    headers: { apikey: KEY, "Content-Type": "application/json", ...(token && { Authorization: `Bearer ${token}` }), ...headers },
    body: body && JSON.stringify(body),
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`Supabase ${r.status}: ${text}`);
  return text ? JSON.parse(text) : null;
}

async function alles() {
  const zeilen = [];
  for (;;) {
    const teil = await anfrage(`/rest/v1/kv_store?select=id,value,updated_at&order=id&limit=500&offset=${zeilen.length}`);
    if (!teil.length) return zeilen;
    zeilen.push(...teil);
  }
}

async function anmelden() {
  if (!fs.existsSync(CODE_DATEI)) throw new Error(`Es fehlt die Datei mit dem Code: ${CODE_DATEI}`);
  const password = fs.readFileSync(CODE_DATEI, "utf8").replace(/^\uFEFF/, "").trim();
  return (await anfrage("/auth/v1/token?grant_type=password", { method: "POST", body: { email: EMAIL, password } })).access_token;
}

const dekodieren = (v) => { try { return JSON.parse(v); } catch { return v; } };
const istObjekt = (v) => v && typeof v === "object";
function unterschiede(alt, neu, pfad) {
  if (JSON.stringify(alt) === JSON.stringify(neu)) return [];
  if (istObjekt(alt) && istObjekt(neu) && Array.isArray(alt) === Array.isArray(neu)) {
    const tiefer = [...new Set([...Object.keys(alt), ...Object.keys(neu)])].flatMap((k) => unterschiede(alt[k], neu[k], `${pfad} > ${k}`));
    return tiefer.length ? tiefer : [`${pfad}: nur die Reihenfolge`];
  }
  return [`${pfad}: ${JSON.stringify(alt) ?? "(neu)"} -> ${JSON.stringify(neu) ?? "(gelöscht)"}`];
}

async function lesen(ordner) {
  if (fs.existsSync(path.join(ordner, "original.json"))) throw new Error("In diesem Ordner liegen schon Daten. Bitte einen neuen Ordner nehmen.");
  const zeilen = await alles();
  fs.mkdirSync(ordner, { recursive: true });
  fs.writeFileSync(path.join(ordner, "original.json"), JSON.stringify(zeilen, null, 2));
  const daten = Object.fromEntries(zeilen.map((z) => [z.id, dekodieren(z.value)]));
  fs.writeFileSync(path.join(ordner, "daten.json"), JSON.stringify(daten, null, 2)); // diese Datei bearbeiten
  console.log(`${zeilen.length} Schlüssel gelesen: ${Object.keys(daten).join(", ")}`);
}

async function schreiben(ordner, ja) {
  const original = JSON.parse(fs.readFileSync(path.join(ordner, "original.json"), "utf8"));
  const neu = JSON.parse(fs.readFileSync(path.join(ordner, "daten.json"), "utf8"));
  const alt = new Map(original.map((z) => [z.id, z.value]));
  for (const id of alt.keys()) if (!(id in neu)) throw new Error(`"${id}" fehlt in daten.json. Ganze Schlüssel werden nie gelöscht.`);
  const text = (v) => (typeof v === "string" ? v : JSON.stringify(v));
  const geaendert = Object.keys(neu).filter((id) => !alt.has(id) || JSON.stringify(dekodieren(alt.get(id))) !== JSON.stringify(neu[id]));
  if (!geaendert.length) return console.log("Keine Änderungen.");
  geaendert.flatMap((id) => unterschiede(alt.has(id) ? dekodieren(alt.get(id)) : undefined, neu[id], id)).forEach((z) => console.log(z));
  if (!ja) return console.log("\nNur Vorschau, nichts gespeichert. Zum Speichern: --ja");
  const token = await anmelden();
  const jetzt = await alles();
  for (const id of geaendert) {
    if (jetzt.find((z) => z.id === id)?.value !== alt.get(id)) throw new Error(`"${id}" wurde inzwischen in der App geändert. Nichts gespeichert, bitte neu lesen.`);
  }
  const updated_at = new Date().toISOString();
  // "sicherung-*.json" steht in .gitignore
  const sicherung = path.join(projekt, `sicherung-vor-aenderung-${updated_at.replace(/[:.]/g, "-")}.json`);
  fs.writeFileSync(sicherung, JSON.stringify({ format: "sauvegarde-arbre", version: 1, dateSauvegarde: updated_at,
    modifieLe: Object.fromEntries(jetzt.map((z) => [z.id, z.updated_at])),
    donnees: Object.fromEntries(jetzt.map((z) => [z.id, z.value])) }, null, 2));
  console.log(`\nSicherung: ${sicherung}`);
  await anfrage("/rest/v1/kv_store?on_conflict=id", { token, method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
    body: geaendert.map((id) => ({ id, value: text(neu[id]), updated_at })) });
  const danach = await alles();
  if (!geaendert.every((id) => danach.find((z) => z.id === id)?.value === text(neu[id]))) throw new Error("Kontrolle fehlgeschlagen: Die Datenbank enthält nicht die neuen Werte.");
  console.log(`Gespeichert und kontrolliert: ${geaendert.join(", ")}`);
}

const [befehl, ordner, option] = process.argv.slice(2);
(async () => {
  if (befehl === "pruefen") { await anmelden(); console.log("Der Code stimmt."); }
  else if (befehl === "lesen" && ordner) await lesen(ordner);
  else if (befehl === "schreiben" && ordner) await schreiben(ordner, option === "--ja");
  else throw new Error("Befehle: pruefen | lesen <ordner> | schreiben <ordner> [--ja]");
})().catch((e) => { console.error(e.message); process.exitCode = 1; });
