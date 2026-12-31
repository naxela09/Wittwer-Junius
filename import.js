// ======================================================================
// Funde importieren (JSON-Datei, Beschreibung in FUNDE-FORMAT.md)
// ----------------------------------------------------------------------
// impLesen      Text -> geprüfte Personen und Heiraten, oder Fehlerliste
// impZuordnen   erkennt bestehende Personen wieder
// impPlan       alles, was die Vorschau zeigt; jede Angabe hat ein Kästchen
// impAnwenden   berechnet den neuen Datenstand, speichert aber NICHTS
// FundeImport   Knopf und Vorschau. Gespeichert wird in app.js (importSpeichern),
//               immer erst nach einer Sicherung.
// Wird VOR app.js geladen; dessen Funktionen werden erst beim Gebrauch gelesen.
// ======================================================================

const IMP_FORMAT = "wittwer-junius-funde";
const IMP_MAX_BYTES = 5 * 1024 * 1024;
const IMP_GEBURT_GRENZE = 1930;

const impNorm = (t) => sansAccents(String(t || "").replace(/ß/g, "ss")).replace(/[^a-z0-9]+/g, " ").trim();
const impName = (p) => `${p?.prenom || ""} ${p?.nom || ""}`.trim() || "(ohne Namen)";
const impJahr = (t) => { const m = String(t || "").match(/\d{4}/); return m ? parseInt(m[0], 10) : null; };
const impLeer = (v) => !String(v ?? "").trim();
const impDatumVon = (e) => String(e?.date || e?.annee || "");
const impJahrVon = (e) => e?.annee || impJahr(e?.date);

function impDatum(t) {
  const iso = String(t).trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return normaliserDate(iso ? `${iso[3]}.${iso[2]}.${iso[1]}` : t);
}

function impGleichesDatum(a, b) {
  const form = (t) => {
    const jm = extraireJourMois(t);
    const vorsatz = (String(t).trim().match(/^(um|ca|vor|nach)\b/i) || [""])[0].toLowerCase();
    return jm ? `${vorsatz}|${jm.jour}.${jm.mois}.${impJahr(t)}` : impNorm(t);
  };
  return form(a) === form(b);
}

// Regel zum Schutz Lebender: kein Sterbejahr bekannt ODER nach 1930 geboren.
function impLebend(geburtsjahr, sterbejahr) {
  const gruende = [];
  if (!sterbejahr) gruende.push("kein Sterbedatum");
  if (geburtsjahr > IMP_GEBURT_GRENZE) gruende.push(`nach ${IMP_GEBURT_GRENZE} geboren`);
  return gruende.length ? gruende.join(", ") : null;
}

// ---------- 1. Datei lesen und prüfen ----------
function impLesen(text) {
  const fehler = [], hinweise = [];
  const abbruch = (m) => ({ fehler: [m], hinweise: [], personen: [], heiraten: [] });
  let datei;
  try { datei = JSON.parse(String(text).replace(/^\uFEFF/, "")); } catch (e) {
    return abbruch("Die Datei ist keine gültige JSON-Datei. Bitten Sie Claude, sie noch einmal vollständig zu erstellen.");
  }
  const istObjekt = (o) => !!o && typeof o === "object" && !Array.isArray(o);
  if (!istObjekt(datei) || datei.format !== IMP_FORMAT) return abbruch(`Das ist keine Funde-Datei. Am Anfang muss "format": "${IMP_FORMAT}" stehen.`);
  if (datei.version !== 1) return abbruch("Diese Version des Formats ist nicht bekannt. Erwartet wird \"version\": 1.");
  if (!Array.isArray(datei.personen) || !datei.personen.length) return abbruch("Die Datei enthält keine Personen.");

  const personen = [], nachKennung = new Map(), roheHeiraten = [];
  datei.personen.forEach((roh, i) => {
    let wo = `Person ${i + 1}`;
    if (!istObjekt(roh)) { fehler.push(`${wo}: Der Eintrag ist nicht lesbar.`); return; }
    const kennung = typeof roh.kennung === "string" ? roh.kennung.trim() : "";
    if (!kennung) { fehler.push(`${wo}: Die Kennung fehlt.`); return; }
    if (nachKennung.has(kennung)) { fehler.push(`${wo}: Die Kennung «${kennung}» kommt doppelt vor.`); return; }
    const txt = (v, feld) => {
      if (v === undefined || v === null) return "";
      if (typeof v !== "string" && typeof v !== "number") { fehler.push(`${wo}: «${feld}» muss ein Text sein.`); return ""; }
      return String(v).trim();
    };
    const unbekannt = (o, erlaubt, bei) => Object.keys(o).filter((k) => !erlaubt.includes(k))
      .forEach((k) => hinweise.push(`${wo}: Das Feld «${bei}${k}» ist unbekannt und wird nicht übernommen.`));
    const datum = (v, feld) => {
      const d = impDatum(txt(v, feld));
      if (d && !impJahr(d)) hinweise.push(`${wo}: Im Datum «${d}» (${feld}) fehlt eine vierstellige Jahreszahl.`);
      return d;
    };
    const ereignis = (feld) => {
      const o = roh[feld];
      if (o === undefined || o === null) return { datum: "", ort: "" };
      if (!istObjekt(o)) { fehler.push(`${wo}: «${feld}» muss aus "datum" und "ort" bestehen.`); return { datum: "", ort: "" }; }
      unbekannt(o, ["datum", "ort"], `${feld}.`);
      return { datum: datum(o.datum, feld), ort: txt(o.ort, `${feld}.ort`) };
    };
    const liste = (feld) => {
      if (roh[feld] === undefined || roh[feld] === null) return [];
      if (!Array.isArray(roh[feld])) { fehler.push(`${wo}: «${feld}» muss eine Liste sein.`); return []; }
      return roh[feld];
    };
    const vorname = txt(roh.vorname, "vorname"), name = txt(roh.name, "name");
    if (!vorname && !name) fehler.push(`${wo}: Vorname und Name fehlen.`);
    wo = `${vorname} ${name}`.trim() || wo;
    unbekannt(roh, ["kennung", "vorname", "name", "karte", "startperson", "geburt", "taufe", "tod", "wohnorte", "vater", "mutter", "heiraten", "notizen"], "");
    let karte = null;
    if (roh.karte !== undefined && roh.karte !== null) {
      const familie = String(roh.karte?.familie ?? "").trim().toLowerCase(), linie = String(roh.karte?.linie ?? "").trim().toLowerCase();
      if (!Object.keys(ARBRES).includes(familie)) fehler.push(`${wo}: Die Familie der Karte muss wittwer, gerber, junius oder klatt sein.`);
      else if (!["", "vater", "mutter"].includes(linie)) fehler.push(`${wo}: Die Linie der Karte muss "vater" oder "mutter" sein.`);
      else karte = { familie, linie };
    }
    if (roh.startperson === true && !karte) fehler.push(`${wo}: Eine Startperson braucht eine Karte mit Familie.`);
    const p = {
      kennung, prenom: vorname, nom: name, karte, startperson: roh.startperson === true,
      geburt: ereignis("geburt"), taufe: ereignis("taufe"), tod: ereignis("tod"),
      wohnorte: liste("wohnorte").map((d) => istObjekt(d) ? { ort: txt(d.ort, "wohnorte.ort"), datum: datum(d.datum, "wohnorte") } : { ort: txt(d, "wohnorte"), datum: "" })
        .filter((d, j, a) => d.ort && a.findIndex((x) => impNorm(x.ort) === impNorm(d.ort) && impGleichesDatum(x.datum, d.datum)) === j),
      vater: txt(roh.vater, "vater"), mutter: txt(roh.mutter, "mutter"),
      notizen: [...new Set(liste("notizen").map((n) => txt(n, "notizen")).filter(Boolean))],
    };
    liste("heiraten").forEach((m) => {
      if (!istObjekt(m)) { fehler.push(`${wo}: Eine Heirat ist nicht lesbar.`); return; }
      unbekannt(m, ["partner", "datum", "ort"], "heiraten.");
      roheHeiraten.push({ a: kennung, b: txt(m.partner, "heiraten.partner"), datum: datum(m.datum, "heiraten"), ort: txt(m.ort, "heiraten.ort"), wo });
    });
    personen.push(p);
    nachKennung.set(kennung, p);
  });

  personen.forEach((p) => {
    [["vater", "Vater"], ["mutter", "Mutter"]].forEach(([f, label]) => {
      if (p[f] && !nachKennung.has(p[f])) fehler.push(`${impName(p)}: ${label} «${p[f]}» gibt es in der Datei nicht.`);
      if (p[f] && p[f] === p.kennung) fehler.push(`${impName(p)}: Die Person kann nicht ihr eigener Elternteil sein.`);
    });
    if (p.vater && p.vater === p.mutter) fehler.push(`${impName(p)}: Vater und Mutter sind dieselbe Person.`);
  });
  Object.keys(ARBRES).forEach((f) => {
    if (personen.filter((p) => p.startperson && p.karte?.familie === f).length > 1) fehler.push(`Für die Familie ${ARBRES[f].nom} gibt es mehr als eine Startperson.`);
  });
  // Dieselbe Heirat darf bei beiden Partnern stehen, muss dann aber übereinstimmen.
  const heiraten = [];
  roheHeiraten.forEach((m) => {
    if (!nachKennung.has(m.b)) { fehler.push(`${m.wo}: Ehepartner «${m.b || "?"}» gibt es in der Datei nicht.`); return; }
    if (m.a === m.b) { fehler.push(`${m.wo}: Die Person kann nicht mit sich selbst verheiratet sein.`); return; }
    const da = heiraten.find((x) => (x.a === m.a && x.b === m.b) || (x.a === m.b && x.b === m.a));
    if (!da) { heiraten.push({ a: m.a, b: m.b, datum: m.datum, ort: m.ort }); return; }
    if ((da.datum && m.datum && !impGleichesDatum(da.datum, m.datum)) || (da.ort && m.ort && impNorm(da.ort) !== impNorm(m.ort))) {
      fehler.push(`${m.wo}: Zur selben Heirat stehen in der Datei zwei verschiedene Angaben.`);
    }
    da.datum = da.datum || m.datum;
    da.ort = da.ort || m.ort;
  });
  return { fehler, hinweise, personen, heiraten };
}

// ---------- 2. Bestehende Personen wiedererkennen ----------
// Ergebnis je Kennung: { sicher: id } | { unklar: [ids] } | {} (= neu)
function impZuordnen(datei, personnes) {
  const res = new Map();
  datei.personen.forEach((p) => {
    const jahr = impJahr(p.geburt.datum);
    const gleicherName = personnes.filter((q) => impNorm(impName(q)) === impNorm(impName(p)));
    const sicher = jahr ? gleicherName.filter((q) => impJahrVon(q.naissance) === jahr) : [];
    if (sicher.length === 1) { res.set(p.kennung, { sicher: sicher[0].id }); return; }
    const erster = (x) => impNorm(x.prenom).split(" ")[0];
    const unklar = sicher.length ? sicher : personnes.filter((q) => {
      const j = impJahrVon(q.naissance);
      if (gleicherName.includes(q)) return !jahr || !j || Math.abs(j - jahr) <= 5;
      return !!jahr && j === jahr && impNorm(q.nom) === impNorm(p.nom) && erster(q) === erster(p);
    });
    res.set(p.kennung, unklar.length ? { unklar: unklar.map((q) => q.id) } : {});
  });
  // Zwei Einträge der Datei für dieselbe bestehende Person: nachfragen.
  const ids = [...res.values()].map((r) => r.sicher).filter(Boolean);
  res.forEach((r, k) => { if (r.sicher && ids.filter((i) => i === r.sicher).length > 1) res.set(k, { unklar: [r.sicher] }); });
  return res;
}

// ---------- 3. Plan für die Vorschau ----------
// wahl: { kennung: id | "neu" | "nein" }
function impPlan(datei, wahl, personnes, notes) {
  const parId = new Map(personnes.map((p) => [p.id, p]));
  const parKennung = new Map(datei.personen.map((p) => [p.kennung, p]));
  const ziel = (k) => wahl[k];
  const istNeu = (k) => wahl[k] === "neu";
  const nameVon = (k) => impName(parId.get(ziel(k)) || parKennung.get(k));
  const lebend = {};
  datei.personen.forEach((p) => {
    const q = parId.get(ziel(p.kennung));
    lebend[p.kennung] = impLebend(impJahrVon(q?.naissance) || impJahr(p.geburt.datum), impJahrVon(q?.deces) || impJahr(p.tod.datum));
  });
  const neue = [], bestehende = [], heiraten = [];
  datei.personen.forEach((p) => {
    const z = ziel(p.kennung), rot = lebend[p.kennung];
    if (z === "neu") { neue.push({ key: `neu|${p.kennung}`, kennung: p.kennung, p, rot, standard: !rot }); return; }
    const q = parId.get(z);
    if (!q) return;
    const punkte = [];
    const punkt = (o) => punkte.push({ key: `${p.kennung}|${z}|${o.feld}|${o.neu}`, konflikt: false, standard: !rot && !o.konflikt, ...o });
    const feld = (name, label, alt, neu, gleich) => {
      if (impLeer(neu)) return;
      if (impLeer(alt)) punkt({ feld: name, label, neu });
      else if (!gleich(alt, neu)) punkt({ feld: name, label, neu, alt: String(alt), konflikt: true });
    };
    const text = (a, b) => impNorm(a) === impNorm(b);
    feld("prenom", "Vorname", q.prenom, p.prenom, text);
    feld("nom", "Name", q.nom, p.nom, text);
    [["naissance", "Geburt", p.geburt], ["bapteme", "Tauf", p.taufe], ["deces", "Todes", p.tod]].forEach(([f, l, e]) => {
      feld(`${f}.date`, l === "Geburt" ? "Geburtsdatum" : `${l}datum`, impDatumVon(q[f]), e.datum, impGleichesDatum);
      feld(`${f}.lieu`, l === "Geburt" ? "Geburtsort" : `${l}ort`, q[f]?.lieu, e.ort, text);
    });
    [["pereId", "Vater", p.vater], ["mereId", "Mutter", p.mutter]].forEach(([f, label, k]) => {
      if (!k || !ziel(k) || ziel(k) === "nein" || q[f] === ziel(k)) return;
      const alt = q[f] ? impName(trouverOuFabriquerPersonne(personnes, q[f])) : undefined;
      punkt({ feld: f, label, neu: nameVon(k), elternteil: k, alt, konflikt: !!q[f] });
    });
    const vorhandene = q.domiciles || [];
    p.wohnorte.forEach((d) => {
      const gleiche = vorhandene.filter((x) => impNorm(x.lieu) === impNorm(d.ort));
      if (gleiche.some((x) => !d.datum || (x.date && impGleichesDatum(x.date, d.datum)))) return;
      const ohneJahr = vorhandene.findIndex((x) => impNorm(x.lieu) === impNorm(d.ort) && impLeer(x.date));
      if (ohneJahr >= 0) punkt({ feld: "domicileDate", label: `Jahr zum Wohnort ${d.ort}`, neu: d.datum, index: ohneJahr });
      else punkt({ feld: "domicile", label: "Weiterer Wohnort", neu: d.ort + (d.datum ? ` (${d.datum})` : ""), wohnort: d });
    });
    if (p.karte && !arbreKeysDe(q).includes(p.karte.familie)) {
      const hatSchon = arbreKeysDe(q).length > 0;
      punkt({ feld: "karte", label: hatSchon ? "Zusätzliche Familie" : "Familie", neu: ARBRES[p.karte.familie].nom, familie: p.karte.familie, ...(hatSchon ? { standard: false } : {}) });
    }
    const flach = (t) => String(t || "").replace(/\s+/g, " ").trim();
    p.notizen.filter((n) => !flach(notes[z]).includes(flach(n))).forEach((n) => punkt({ feld: "notiz", label: "Notiz wird angehängt", neu: n }));
    bestehende.push({ kennung: p.kennung, q, p, rot, punkte });
  });

  datei.heiraten.forEach((m, i) => {
    if ([m.a, m.b].some((k) => !ziel(k) || ziel(k) === "nein")) return;
    const rot = [m.a, m.b].filter((k) => lebend[k]).map(nameVon).join(" und ") || null;
    const passt = (von, zu) => (parId.get(ziel(von))?.mariages || []).find((x) => x.partnerId ? x.partnerId === ziel(zu) : impNorm(impName(x)) === impNorm(nameVon(zu)));
    const seiten = [passt(m.a, m.b), passt(m.b, m.a)].filter(Boolean);
    const alt = seiten.length ? { date: seiten.map((s) => s.date).find(Boolean) || "", lieu: seiten.map((s) => s.lieu).find(Boolean) || "" } : null;
    const basis = { heirat: m, titel: `${nameVon(m.a)} und ${nameVon(m.b)}`, rot };
    const key = `heirat|${i}|${ziel(m.a)}|${ziel(m.b)}`;
    if (!alt) { heiraten.push({ ...basis, key, art: "neu", standard: !rot, text: [m.datum, m.ort].filter(Boolean).join(", ") || "ohne Datum und Ort" }); return; }
    [["date", "Datum der Heirat", m.datum, impGleichesDatum], ["lieu", "Ort der Heirat", m.ort, (a, b) => impNorm(a) === impNorm(b)]].forEach(([f, label, neu, gleich]) => {
      if (impLeer(neu) || (!impLeer(alt[f]) && gleich(alt[f], neu))) return;
      const konflikt = !impLeer(alt[f]);
      heiraten.push({ ...basis, key: `${key}|${f}`, art: f, label, text: neu, neu, alt: alt[f], konflikt, standard: !rot && !konflikt });
    });
  });
  return { neue, bestehende, heiraten, parKennung, wahl };
}

const impGewaehlt = (auswahl, x) => auswahl[x.key] ?? x.standard;

// ---------- 4. Neuen Datenstand berechnen (speichert nichts) ----------
// stand = { personnes (wirksamer Stand), ajouts, modifications, notes }
function impAnwenden(plan, auswahl, stand, heute) {
  const an = (x) => impGewaehlt(auswahl, x);
  const hinweise = [], fehler = [];
  const ajouts = { ...stand.ajouts }, modifications = { ...stand.modifications }, notes = { ...stand.notes };
  const kopie = new Map(stand.personnes.map((p) => [p.id, { ...p }]));
  const geaendert = new Map(); // id -> Set der geänderten Felder (bestehende Personen)
  const setze = (id, f, wert) => {
    kopie.get(id)[f] = wert;
    if (!neueIds.has(id)) geaendert.set(id, (geaendert.get(id) || new Set()).add(f));
  };
  const stempel = `${heute.getDate()}. ${MOIS_NOMS[heute.getMonth()]} ${heute.getFullYear()}`;
  let notizen = 0;
  const notiz = (id, t) => { notes[id] = [String(notes[id] || "").trimEnd(), `[Import ${stempel}] ${t}`].filter(Boolean).join("\n\n"); notizen++; };

  // Neue Personen
  const idVon = {}, neueIds = new Set();
  Object.entries(plan.wahl).forEach(([k, z]) => { if (z && z !== "neu" && z !== "nein") idVon[k] = z; });
  const doppelt = Object.values(idVon).find((id, i, a) => a.indexOf(id) !== i);
  if (doppelt) fehler.push(`Zwei Einträge der Datei sind derselben Person zugeordnet: ${impName(kopie.get(doppelt))}. Bitte ändern Sie eine Auswahl.`);
  const neue = plan.neue.filter(an);
  neue.forEach((x, i) => { const id = `ajout-${heute.getTime()}-${i}${Math.random().toString(36).slice(2, 8)}`; idVon[x.kennung] = id; neueIds.add(id); });
  const ereignis = (e) => ({ date: e.datum, annee: impJahr(e.datum), lieu: e.ort });
  neue.forEach(({ p }) => {
    const id = idVon[p.kennung];
    kopie.set(id, {
      id, estFratrie: true, prenom: p.prenom, nom: p.nom, naissance: ereignis(p.geburt),
      ...(p.taufe.datum || p.taufe.ort ? { bapteme: ereignis(p.taufe) } : {}),
      deces: p.tod.datum || p.tod.ort ? { ...ereignis(p.tod), cimetiere: "" } : null,
      profession: { metier: "" }, religion: "", domiciles: p.wohnorte.map((d) => ({ date: d.datum, lieu: d.ort })), mariages: [],
      pereId: idVon[p.vater] || null, mereId: idVon[p.mutter] || null, remarque: "", sourceUrl: "", liensSources: [],
      _arbreKey: p.karte?.familie || null, _arbreKeys: p.karte ? [p.karte.familie] : [],
    });
    p.notizen.forEach((t) => notiz(id, t));
  });

  // Ergänzungen bei bestehenden Personen
  const familien = [];
  plan.bestehende.forEach(({ q, punkte }) => punkte.filter(an).forEach((x) => {
    const id = q.id, akt = kopie.get(id);
    const [f, teil] = x.feld.split(".");
    if (teil === "date") setze(id, f, { lieu: "", ...(f === "deces" ? { cimetiere: "" } : {}), ...(akt[f] || {}), date: x.neu, annee: impJahr(x.neu) });
    else if (teil === "lieu") setze(id, f, { date: "", annee: null, ...(f === "deces" ? { cimetiere: "" } : {}), ...(akt[f] || {}), lieu: x.neu });
    else if (x.elternteil) { if (idVon[x.elternteil]) setze(id, f, idVon[x.elternteil]); }
    else if (f === "domicile") setze(id, "domiciles", [...(akt.domiciles || []), { date: x.wohnort.datum, lieu: x.wohnort.ort }]);
    else if (f === "domicileDate") setze(id, "domiciles", akt.domiciles.map((d, i) => i === x.index ? { ...d, date: x.neu } : d));
    else if (f === "notiz") notiz(id, x.neu);
    else if (f === "karte") familien.push([id, x.familie]);
    else setze(id, f, x.neu);
  }));

  // Heiraten: immer bei beiden Partnern eintragen
  let heiraten = 0;
  plan.heiraten.filter(an).forEach((x) => {
    const a = idVon[x.heirat.a], b = idVon[x.heirat.b];
    if (!a || !b) return;
    [[a, b], [b, a]].forEach(([ich, du]) => {
      const partner = kopie.get(du), liste = kopie.get(ich).mariages || [];
      const i = liste.findIndex((m) => m.partnerId ? m.partnerId === du : impNorm(impName(m)) === impNorm(impName(partner)));
      const alt = i >= 0 ? liste[i] : { date: "", lieu: "", dateDivorce: "" };
      const neu = { ...alt, partnerId: du, prenom: partner.prenom, nom: partner.nom };
      if (x.art === "neu") { neu.date = x.heirat.datum; neu.lieu = x.heirat.ort; } else neu[x.art] = x.neu;
      setze(ich, "mariages", i >= 0 ? liste.map((m, j) => j === i ? neu : m) : [...liste, neu]);
    });
    heiraten++;
  });
  // Geänderte Namen auch bei den Partnern nachführen
  [...geaendert].filter(([, f]) => f.has("prenom") || f.has("nom")).forEach(([id]) => {
    const p = kopie.get(id);
    [...kopie.values()].filter((q) => (q.mariages || []).some((m) => m.partnerId === id))
      .forEach((q) => setze(q.id, "mariages", q.mariages.map((m) => m.partnerId === id ? { ...m, prenom: p.prenom, nom: p.nom } : m)));
  });

  // Kreis in den Eltern-Verbindungen (jemand wäre sein eigener Vorfahre)?
  const vorfahren = (id) => {
    const s = new Set(), offen = [id];
    while (offen.length) { const p = kopie.get(offen.pop()); [p?.pereId, p?.mereId].forEach((e) => { if (e && !s.has(e)) { s.add(e); offen.push(e); } }); }
    return s;
  };
  const kreis = [...kopie.keys()].find((id) => vorfahren(id).has(id));
  if (kreis) fehler.push(`Die Eltern-Verbindungen ergeben einen Kreis: ${impName(kopie.get(kreis))} wäre sein oder ihr eigener Vorfahre.`);

  // Startpersonen, Familien, Generation, direkte Linie
  plan.bestehende.filter((x) => x.p.startperson && !(x.q.racineDe || []).includes(x.p.karte.familie))
    .forEach((x) => hinweise.push(`${impName(x.q)}: Eine bestehende Person wählen Sie bitte direkt bei der Familie als Startperson.`));
  neue.filter((x) => x.p.startperson).forEach(({ p }) => {
    const f = p.karte.familie, schon = [...kopie.values()].find((q) => (q.racineDe || []).includes(f));
    if (schon) { hinweise.push(`${impName(p)}: Die Familie ${ARBRES[f].nom} hat schon eine Startperson (${impName(schon)}). Sie bleibt.`); return; }
    const id = idVon[p.kennung];
    kopie.get(id).racineDe = [f];
    kopie.get(id).generation = 7;
    if (!kreis) vorfahren(id).forEach((v) => { if (!neueIds.has(v)) familien.push([v, f]); else if (!arbreKeysDe(kopie.get(v)).includes(f)) kopie.get(v)._arbreKeys = [...arbreKeysDe(kopie.get(v)), f]; });
  });
  for (let weiter = true, n = 0; weiter && n < 1000; n++) {
    weiter = false;
    const verbinde = (x, y, abstand) => { // y liegt "abstand" Generationen unter x
      [[x, y, abstand], [y, x, -abstand]].forEach(([von, zu, d]) => {
        if (!von || !zu || !neueIds.has(zu.id)) return;
        if (Number.isFinite(von.generation) && !Number.isFinite(zu.generation)) { zu.generation = von.generation + d; weiter = true; }
        if (!arbreKeysDe(zu).length && arbreKeysDe(von).length) { zu._arbreKeys = [...arbreKeysDe(von)]; zu._arbreKey = zu._arbreKeys[0]; weiter = true; }
      });
    };
    kopie.forEach((p) => {
      [p.pereId, p.mereId].forEach((e) => verbinde(kopie.get(e), p, 1));
      (p.mariages || []).forEach((m) => verbinde(p, kopie.get(m.partnerId), 0));
    });
  }
  const direkt = new Set();
  if (!kreis) kopie.forEach((p) => { if ((p.racineDe || []).length) { direkt.add(p.id); vorfahren(p.id).forEach((v) => direkt.add(v)); } });

  // Ergebnis zusammensetzen
  neueIds.forEach((id) => { const p = kopie.get(id); if (!Number.isFinite(p.generation)) p.generation = 7; p.estFratrie = !direkt.has(id); ajouts[id] = p; });
  geaendert.forEach((felder, id) => {
    const teil = {};
    felder.forEach((f) => { teil[f] = kopie.get(id)[f]; });
    modifications[id] = { ...(modifications[id] || {}), ...teil };
  });
  // Familien stehen in personnes_ajoutees (wie bei "Als Startperson verwenden"),
  // sonst würden spätere Änderungen dort überdeckt.
  familien.forEach(([id, f]) => {
    [ajouts, modifications].forEach((o, i) => {
      if (!o[id] || (i === 1 && !o[id]._arbreKeys)) return;
      if (!arbreKeysDe(o[id]).includes(f)) o[id] = { ...o[id], _arbreKeys: [...arbreKeysDe(o[id]), f] };
    });
  });

  // Passt die Karte (Vater- oder Mutterlinie) zu den Verbindungen?
  if (!kreis) {
    const lignes = calculerArbresGraphiques([...kopie.values()], {});
    neue.filter(({ p }) => p.karte && !kopie.get(idVon[p.kennung]).racineDe).forEach(({ p }) => {
      const id = idVon[p.kennung], f = p.karte.familie;
      const seiten = [id, ...vorfahren(id)].reduce((s, v) => s.length ? s : ["pere", "mere"].filter((c) => lignes[`${f}_${c}`].personnes[v]), []);
      if (!seiten.length) {
        const angeheiratet = (kopie.get(id).mariages || []).length > 0;
        hinweise.push(`${impName(p)}: ist nicht über Eltern mit dem Baum der Familie ${ARBRES[f].nom} verbunden${angeheiratet ? " und erscheint nur auf dem Blatt des Ehepartners" : ""} und über «Suchen».`);
      } else if (seiten.length === 1 && p.karte.linie && (seiten[0] === "pere") !== (p.karte.linie === "vater")) {
        hinweise.push(`${impName(p)}: In der Datei steht ${p.karte.linie === "vater" ? "Vaterlinie" : "Mutterlinie"}, nach den Eltern ist es aber die ${seiten[0] === "pere" ? "Vaterlinie" : "Mutterlinie"}. Der Baum richtet sich nach den Eltern.`);
      }
    });
  }
  const ergaenzt = plan.bestehende.filter((x) => x.punkte.some(an)).length;
  return { fehler, hinweise, ajouts, modifications, notes, idVon, zahlen: { neu: neue.length, ergaenzt, heiraten, notizen }, leer: !neue.length && !ergaenzt && !heiraten };
}

// ---------- 5. Knopf und Vorschau ----------
function FundeImport({ fs, stand, onSpeichern }) {
  const h = React.createElement;
  const eingabe = React.useRef(null);
  const [datei, setDatei] = React.useState(null); // { name, ...impLesen, zuordnung }
  const [wahl, setWahl] = React.useState({});
  const [auswahl, setAuswahl] = React.useState({});
  const [enCours, setEnCours] = React.useState(false);
  const [meldung, setMeldung] = React.useState(null);
  const [erfolg, setErfolg] = React.useState(null);

  const lesen = async (e) => {
    const f = e.target.files && e.target.files[0];
    e.target.value = "";
    if (!f) return;
    setErfolg(null); setMeldung(null); setAuswahl({});
    let d;
    try {
      d = f.size > IMP_MAX_BYTES ? { fehler: ["Die Datei ist zu gross (höchstens 5 MB)."], hinweise: [], personen: [], heiraten: [] } : impLesen(await f.text());
    } catch (err) {
      console.error("Fehler beim Lesen der Funde:", err);
      d = { fehler: ["Die Datei konnte nicht gelesen werden."], hinweise: [], personen: [], heiraten: [] };
    }
    const zuordnung = d.fehler.length ? new Map() : impZuordnen(d, stand.personnes);
    const start = {};
    zuordnung.forEach((z, k) => { start[k] = z.sicher || (z.unklar ? "" : "neu"); });
    setWahl(start);
    setDatei({ name: f.name, ...d, zuordnung });
  };

  const plan = React.useMemo(() => datei && !datei.fehler.length ? impPlan(datei, wahl, stand.personnes, stand.notes) : null, [datei, wahl, stand]);
  const probe = React.useMemo(() => plan ? impAnwenden(plan, auswahl, stand, new Date()) : null, [plan, auswahl, stand]);
  const offen = datei ? Object.values(wahl).filter((z) => z === "").length : 0;
  const schliessen = () => { if (!enCours) { setDatei(null); setMeldung(null); } };

  const uebernehmen = async () => {
    if (enCours || offen || !probe || probe.fehler.length || probe.leer) return;
    setEnCours(true); setMeldung(null);
    let r;
    try { r = await onSpeichern(probe); } catch (err) { console.error("Fehler beim Import:", err); r = { ok: false, text: "Der Import ist fehlgeschlagen." }; }
    setEnCours(false);
    if (r.ok) { setErfolg({ ...probe.zahlen, sicherung: r.sicherung }); setDatei(null); } else setMeldung(r.text);
  };

  const ROT = "#B3261E";
  const kasten = (rot) => ({ border: `2px solid ${rot ? ROT : INK_SOFT}`, background: rot ? "#FBE3E0" : "#FFFFFF", borderRadius: 12, padding: "12px 14px", marginBottom: 12, fontSize: fs(16), lineHeight: 1.45, overflowWrap: "anywhere" });
  const abschnitt = (titel, n) => h("h3", { style: { fontSize: fs(19), margin: "22px 0 10px" } }, `${titel} (${n})`);
  const haken = (x, inhalt, gesperrt) => h("label", { key: x.key, style: { display: "flex", gap: 10, alignItems: "flex-start", padding: "4px 0", cursor: "pointer", opacity: gesperrt ? 0.55 : 1 } },
    h("input", { type: "checkbox", style: { width: 22, height: 22, flex: "0 0 auto", marginTop: 1 }, disabled: enCours || !!gesperrt, checked: !gesperrt && impGewaehlt(auswahl, x), onChange: (e) => { const v = e.target.checked; setAuswahl((a) => ({ ...a, [x.key]: v })); } }),
    h("span", null, inhalt));
  const warnung = (grund) => h("div", { style: { color: ROT, fontWeight: 700 } }, `⚠️ Mögliche lebende Person (${grund})`);
  const widerspruch = (label, alt, neu) => h("span", null, h("strong", { style: { color: ROT } }, `WIDERSPRUCH ${label}: `), `vorhanden «${alt}», in der Datei «${neu}». Anhaken ersetzt die vorhandene Angabe.`);
  const ev = (e) => [e.datum, e.ort].filter(Boolean).join(", ");
  const jahre = (q) => { const g = impDatumVon(q.naissance), t = impDatumVon(q.deces); return [g && `geb. ${g}`, t && `gest. ${t}`].filter(Boolean).join(", ") || "Jahre unbekannt"; };
  const erreichbar = (k) => { const z = wahl[k]; return z === "neu" ? impGewaehlt(auswahl, plan.neue.find((x) => x.kennung === k)) : !!z && z !== "nein"; };
  const elternText = (k) => { const q = stand.personnes.find((x) => x.id === wahl[k]); return `${impName(q || plan.parKennung.get(k))}${erreichbar(k) ? "" : " (entfällt, wird nicht übernommen)"}`; };

  const vorschau = () => {
    const unklar = datei.personen.filter((p) => datei.zuordnung.get(p.kennung)?.unklar);
    const mitPunkten = plan.bestehende.filter((x) => x.punkte.length);
    const alleHinweise = [...datei.hinweise, ...probe.hinweise];
    return h("div", null,
      unklar.length > 0 && h("section", null, abschnitt("Unklar – bitte wählen", unklar.length), unklar.map((p) => h("div", { key: p.kennung, style: kasten(false) },
        h("div", { style: { fontWeight: 700 } }, `${impName(p)}${ev(p.geburt) ? `, geb. ${ev(p.geburt)}` : ""}: Wer ist das?`),
        [...datei.zuordnung.get(p.kennung).unklar.map((id) => { const q = stand.personnes.find((x) => x.id === id); return [id, `Schon erfasst: ${impName(q)}, ${jahre(q)}`]; }), ["neu", "Eine neue Person"], ["nein", "Überspringen"]]
          .map(([wert, text]) => h("label", { key: wert, style: { display: "flex", gap: 10, padding: "4px 0", cursor: "pointer" } },
            h("input", { type: "radio", name: `imp-${p.kennung}`, disabled: enCours, checked: wahl[p.kennung] === wert, style: { width: 20, height: 20, flex: "0 0 auto" }, onChange: () => setWahl((w) => ({ ...w, [p.kennung]: wert })) }), text))))),
      plan.neue.length > 0 && h("section", null, abschnitt("Neue Personen", plan.neue.length), plan.neue.map((x) => { const p = x.p; return h("div", { key: x.key, "data-rot": !!x.rot, style: kasten(x.rot) },
        x.rot && warnung(x.rot),
        haken(x, h("strong", null, impName(p))),
        h("div", { style: { paddingLeft: 32 } }, [
          ev(p.geburt) && `Geburt: ${ev(p.geburt)}`, ev(p.taufe) && `Taufe: ${ev(p.taufe)}`, ev(p.tod) && `Tod: ${ev(p.tod)}`,
          p.wohnorte.length > 0 && `Wohnorte: ${p.wohnorte.map((d) => d.ort + (d.datum ? ` (${d.datum})` : "")).join("; ")}`,
          p.karte && `Karte: ${ARBRES[p.karte.familie].nom}${p.karte.linie ? `, ${p.karte.linie === "vater" ? "Vaterlinie" : "Mutterlinie"}` : ""}${p.startperson ? " (Startperson)" : ""}`,
          p.vater && `Vater: ${elternText(p.vater)}`, p.mutter && `Mutter: ${elternText(p.mutter)}`,
          ...p.notizen.map((n) => `Notiz: «${n}»`),
        ].filter(Boolean).map((t, i) => h("div", { key: i }, t)))); })),
      mitPunkten.length > 0 && h("section", null, abschnitt("Ergänzungen bei bestehenden Personen", mitPunkten.length), mitPunkten.map((x) => h("div", { key: x.kennung, "data-rot": !!x.rot, style: kasten(x.rot) },
        h("div", { style: { fontWeight: 700 } }, `${impName(x.q)}, ${jahre(x.q)}`),
        x.rot && warnung(x.rot),
        x.punkte.map((y) => { const weg = y.elternteil && !erreichbar(y.elternteil); return haken(y, y.konflikt ? widerspruch(y.label, y.alt, y.neu) : `${y.label}: ${y.feld === "notiz" ? `«${y.neu}»` : y.neu}${weg ? " (entfällt, wird nicht übernommen)" : ""}`, weg); })))),
      plan.heiraten.length > 0 && h("section", null, abschnitt("Heiraten", plan.heiraten.length), plan.heiraten.map((x) => { const weg = !erreichbar(x.heirat.a) || !erreichbar(x.heirat.b); return h("div", { key: x.key, "data-rot": !!x.rot, style: kasten(x.rot) },
        x.rot && h("div", { style: { color: ROT, fontWeight: 700 } }, `⚠️ Mögliche lebende Person: ${x.rot}`),
        haken(x, h("span", null, h("strong", null, x.titel), ": ", x.konflikt ? widerspruch(x.label, x.alt, x.neu) : `${x.label ? `${x.label}: ` : ""}${x.text}`, weg && " (entfällt, eine Person wird nicht übernommen)"), weg)); })),
      !unklar.length && !plan.neue.length && !mitPunkten.length && !plan.heiraten.length && h("p", { style: { fontSize: fs(17) } }, "Alles aus dieser Datei ist schon im Stammbaum. Es gibt nichts zu übernehmen."),
      alleHinweise.length > 0 && h("section", null, abschnitt("Hinweise", alleHinweise.length), h("ul", { style: { fontSize: fs(15), lineHeight: 1.5, paddingLeft: 22 } }, alleHinweise.map((t, i) => h("li", { key: i }, t)))));
  };

  const fehler = datei ? [...datei.fehler, ...(probe?.fehler || [])] : [];
  const bereit = !!probe && !fehler.length && !offen && !probe.leer && !enCours;
  const knopf = { flex: "1 1 160px", padding: "12px", fontSize: fs(17) };
  return h("div", { style: { maxWidth: 620, margin: "16px auto 0", textAlign: "center" } },
    h("input", { ref: eingabe, type: "file", accept: ".json,application/json", "aria-label": "Funde-Datei wählen", style: { display: "none" }, onChange: lesen }),
    h("button", { type: "button", className: "btn-big", style: { padding: "12px 24px", fontSize: fs(20) }, onClick: () => eingabe.current.click() }, "Funde importieren"),
    erfolg && h("div", { role: "status", style: { background: "#1E5631", color: "#fff", borderRadius: 14, padding: "18px 22px", marginTop: 16, fontSize: fs(18), lineHeight: 1.5 } },
      h("div", { style: { fontWeight: 700, fontSize: fs(22) } }, "Funde übernommen"),
      h("div", null, `Neue Personen: ${erfolg.neu} · Ergänzte Personen: ${erfolg.ergaenzt} · Heiraten: ${erfolg.heiraten} · Notizen: ${erfolg.notizen}`),
      h("div", { style: { overflowWrap: "anywhere" } }, erfolg.sicherung ? `Sicherung von vorher: ${erfolg.sicherung}` : "Es gab vorher noch keine Daten zu sichern.")),
    datei && h("div", { style: { position: "fixed", inset: 0, background: "rgba(46,35,24,0.55)", display: "flex", alignItems: "flex-start", justifyContent: "center", padding: "20px 12px", zIndex: 60, overflowY: "auto", textAlign: "left" } },
      h("div", { role: "dialog", "aria-modal": true, "aria-label": "Funde importieren", style: { background: PAPER, border: `3px solid ${INK}`, borderRadius: 20, padding: 22, width: "100%", maxWidth: 720, boxSizing: "border-box" } },
        h("h2", { style: { fontFamily: "'Fraunces', Georgia, serif", fontSize: fs(24), margin: "0 0 6px", overflowWrap: "anywhere" } }, `Funde aus «${datei.name}»`),
        !datei.fehler.length && h("p", { style: { fontSize: fs(15), color: INK_SOFT, margin: 0 } }, "Noch ist nichts gespeichert. Übernommen wird nur, was angehakt ist. Alles Übernommene kann jeder lesen, der den Link zum Stammbaum kennt."),
        plan && vorschau(),
        fehler.length > 0 && h("div", { role: "alert", style: { ...kasten(true), marginTop: 14 } }, h("strong", null, datei.fehler.length ? "Diese Datei kann nicht importiert werden:" : "So kann nicht gespeichert werden:"), h("ul", { style: { margin: "6px 0 0", paddingLeft: 22 } }, fehler.slice(0, 20).map((t, i) => h("li", { key: i }, t)), fehler.length > 20 && h("li", null, `… und ${fehler.length - 20} weitere`))),
        meldung && h("div", { role: "alert", style: { ...kasten(true), marginTop: 14, fontWeight: 700 } }, meldung),
        offen > 0 && h("p", { style: { fontSize: fs(16), fontWeight: 700 } }, `Bitte wählen Sie zuerst bei «Unklar» aus (noch ${offen}).`),
        h("div", { style: { display: "flex", flexWrap: "wrap", gap: 10, marginTop: 18 } },
          h("button", { type: "button", className: "btn-big", style: knopf, disabled: enCours, onClick: schliessen }, plan ? "Abbrechen" : "Schliessen"),
          plan && h("button", { type: "button", className: "btn-big btn-primary", style: { ...knopf, opacity: bereit ? 1 : 0.5 }, disabled: !bereit, onClick: uebernehmen }, enCours ? "Wird gesichert und gespeichert…" : "Übernehmen")))));
}
