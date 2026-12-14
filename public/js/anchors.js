// Prüft, ob Markierungen noch auf ihrem Text sitzen, und setzt sie bei Änderungen am Buch neu.
//
// Eine Markierung speichert Kapitel (c), Absatz und Zeichenstellen (s) sowie den markierten
// Wortlaut (q). Wird das Buch später bearbeitet (Kapitel eingefügt, Sätze geändert), passt die
// Stelle nicht mehr. Dann wird der Wortlaut im neuen Text gesucht. Gefunden: Markierung wird
// dorthin verschoben, die Notiz bleibt erhalten. Nicht gefunden: Markierung gilt als "verloren"
// (wird nicht im Text gezeichnet, bleibt aber mit Notiz in der Notizenliste).

const SEP = ' … ';
const MIN_CROSS = 30; // Kapitelübergreifend nur suchen, wenn der Wortlaut lang genug ist

// Abschnitt 0 ist die Titelseite, Abschnitt n ist book.chapters[n - 1]
function paragraphs(book, c) {
  if (!Number.isInteger(c) || c < 1 || c > book.chapters.length) return null;
  return book.chapters[c - 1].paras;
}

function textAt(book, h) {
  const paras = paragraphs(book, h.c);
  if (!paras) return null;
  const parts = [];
  for (const [p, a, b] of h.s) {
    const para = paras[p];
    if (!para || b > para.x.length || a >= b) return null;
    parts.push(para.x.slice(a, b));
  }
  return parts.join(SEP);
}

export function isAnchored(book, h) {
  return textAt(book, h) === h.q;
}

// Sucht alle Teile des Wortlauts in einem Kapitel, in Lesereihenfolge, nahe der alten Stelle
function locate(paras, parts, hint) {
  const segs = [];
  let from = 0;
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (!part) return null;
    const ref = hint[i] || hint[0] || [0, 0, 0];
    let best = null;
    for (let p = from; p < paras.length; p++) {
      const text = paras[p].x;
      let pos = text.indexOf(part);
      while (pos !== -1) {
        const dist = Math.abs(p - ref[0]) * 1e6 + Math.abs(pos - ref[1]);
        if (!best || dist < best.dist) best = { p, a: pos, dist };
        pos = text.indexOf(part, pos + 1);
      }
    }
    if (!best) return null;
    segs.push([best.p, best.a, best.a + part.length]);
    from = best.p;
  }
  return segs;
}

// highlights: Liste der nicht gelöschten Markierungen.
// Ergebnis: { moved: [{ id, c, s }], lost: [id, ...] }
export function healHighlights(book, highlights) {
  const moved = [];
  const lost = [];
  const chapters = book.chapters.length;
  for (const h of highlights) {
    if (isAnchored(book, h)) continue;
    let parts = String(h.q || '').split(SEP);
    if (parts.length !== h.s.length) parts = [String(h.q || '')];
    const total = parts.reduce((n, x) => n + x.length, 0);
    let found = null;
    // 1) im eigenen Kapitel: nahe der alten Stelle suchen
    if (h.c >= 1 && h.c <= chapters) {
      const segs = locate(book.chapters[h.c - 1].paras, parts, h.s);
      if (segs) found = { id: h.id, c: h.c, s: segs };
    }
    // 2) in einem anderen Kapitel (z. B. wenn Kapitel eingefügt wurden): nur bei langem,
    //    eindeutigem Wortlaut. Sonst lieber "verloren" als an die falsche Stelle gesetzt.
    if (!found && total >= MIN_CROSS) {
      const hits = [];
      for (let c = 1; c <= chapters; c++) {
        if (c === h.c) continue;
        const segs = locate(book.chapters[c - 1].paras, parts, h.s);
        if (segs) hits.push({ id: h.id, c, s: segs });
      }
      if (hits.length === 1) found = hits[0];
    }
    if (found) moved.push(found);
    else lost.push(h.id);
  }
  return { moved, lost };
}
