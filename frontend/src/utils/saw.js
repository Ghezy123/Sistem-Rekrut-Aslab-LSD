/**
 * Pure Simple Additive Weighting (SAW) Decision Support System (SPK) engine.
 * Single source of truth shared by InputNilaiPage, SawDetailModal, and CSV export.
 *
 * Formulas:
 * - Benefit: r_ij = x_ij / max(x_j)   (0 if max(x_j) === 0)
 * - Cost:    r_ij = min(x_j) / x_ij   (if min(x_j) === 0: x_ij === 0 -> 1, x_ij > 0 -> 0)
 * - Weight:  w_j  = bobot_j / 100     (sum of bobot_j must equal 100)
 * - Score:   V_i  = sum(w_j * r_ij)   in [0, 1]
 */

export const MAX_CRITERIA = 10;

export const DEFAULT_CRITERIA_TEMPLATE = [
  { kode: 'C1', nama: 'Wawancara', tipe: 'benefit', bobot: 34, nilaiMaks: 100, urutan: 1 },
  { kode: 'C2', nama: 'Latihan', tipe: 'benefit', bobot: 33, nilaiMaks: 100, urutan: 2 },
  { kode: 'C3', nama: 'Tugas Besar', tipe: 'benefit', bobot: 33, nilaiMaks: 100, urutan: 3 },
];

export function distributeEqualWeights(count) {
  const n = Math.max(1, Math.min(MAX_CRITERIA, Math.floor(Number(count) || 1)));
  const base = Math.floor(100 / n);
  const rem = 100 - base * n;
  return Array.from({ length: n }, (_, i) => (i < rem ? base + 1 : base));
}

export function parseCriterionScore(raw, maxScore = 100) {
  if (raw === '' || raw === null || raw === undefined) return '';
  const cleaned = typeof raw === 'string' ? raw.trim().replace(',', '.') : String(raw);
  if (cleaned === '') return '';
  const num = Number(cleaned);
  if (!Number.isFinite(num)) return null;
  const maxVal = Number.isFinite(Number(maxScore)) && Number(maxScore) > 0 ? Number(maxScore) : 100;
  const clamped = Math.max(0, Math.min(maxVal, num));
  return Math.round(clamped * 100) / 100;
}

export function formatRawScore(val) {
  if (val === '' || val === null || val === undefined) return '—';
  const num = Number(val);
  if (!Number.isFinite(num)) return '—';
  if (Number.isInteger(num)) return String(num);
  return String(Number(num.toFixed(2)));
}

export function formatSawScore(val, digits = 3) {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—';
  return Number(val).toFixed(digits);
}

function defaultReadScore(app, criterion) {
  const v = app?.scores?.[criterion.id];
  if (v === '' || v === null || v === undefined) return '';
  const num = Number(v);
  return Number.isFinite(num) && num >= 0 ? num : '';
}

export function computeSaw(applicants = [], criteria = [], readScore = defaultReadScore) {
  const safeApps = Array.isArray(applicants) ? applicants : [];
  const safeCriteria = Array.isArray(criteria) ? criteria : [];
  const totalBobot = safeCriteria.reduce((sum, c) => sum + (Number(c.bobot) || 0), 0);
  const validWeights = safeCriteria.length > 0 && totalBobot === 100;

  const byAppId = new Map();
  const completeEntries = [];
  let incompleteVerifiedCount = 0;

  for (const app of safeApps) {
    const isVerified = app?.statusBerkas === 'Terverifikasi';
    const raw = {};
    let isComplete = isVerified && safeCriteria.length > 0;
    for (const c of safeCriteria) {
      const val = readScore(app, c);
      if (val === '' || val === null || val === undefined || !Number.isFinite(Number(val))) {
        raw[c.id] = null;
        isComplete = false;
      } else {
        raw[c.id] = Number(val);
      }
    }
    if (isVerified && safeCriteria.length > 0 && !isComplete) {
      incompleteVerifiedCount += 1;
    }
    if (isComplete) {
      completeEntries.push({ app, raw });
    } else {
      byAppId.set(app.id, {
        complete: false,
        raw,
        normalized: {},
        weighted: {},
        score: null,
        rank: null,
      });
    }
  }

  const extremumByCriterion = {};
  let hasZeroCost = false;

  for (const c of safeCriteria) {
    if (completeEntries.length === 0) {
      extremumByCriterion[c.id] = { tipe: c.tipe === 'cost' ? 'cost' : 'benefit', value: null };
      continue;
    }
    const vals = completeEntries.map((e) => e.raw[c.id]);
    if (c.tipe === 'cost') {
      const minVal = Math.min(...vals);
      if (minVal === 0) hasZeroCost = true;
      extremumByCriterion[c.id] = { tipe: 'cost', value: minVal };
    } else {
      const maxVal = Math.max(...vals);
      extremumByCriterion[c.id] = { tipe: 'benefit', value: maxVal };
    }
  }

  const rankedRows = [];
  for (const { app, raw } of completeEntries) {
    const normalized = {};
    const weighted = {};
    let total = 0;

    for (const c of safeCriteria) {
      const x = raw[c.id];
      const ext = extremumByCriterion[c.id]?.value;
      let r = 0;
      if (c.tipe === 'cost') {
        if (ext === 0) {
          r = x === 0 ? 1 : 0;
        } else if (x > 0 && ext !== null) {
          r = ext / x;
        }
      } else {
        r = ext && ext > 0 ? x / ext : 0;
      }
      const w = (Number(c.bobot) || 0) / 100;
      const wr = w * r;
      normalized[c.id] = r;
      weighted[c.id] = wr;
      total += wr;
    }

    const score = validWeights ? total : null;
    const entry = {
      app,
      complete: true,
      raw,
      normalized,
      weighted,
      score,
      sortKey: score === null ? -1 : Math.round(score * 1_000_000),
      rank: null,
    };
    rankedRows.push(entry);
  }

  rankedRows.sort((a, b) => {
    if (b.sortKey !== a.sortKey) return b.sortKey - a.sortKey;
    return String(a.app?.nama || '').localeCompare(String(b.app?.nama || ''), 'id');
  });

  // Standard competition ranking (1, 1, 3 on exact ties)
  for (let i = 0; i < rankedRows.length; i += 1) {
    const row = rankedRows[i];
    if (row.score === null) {
      row.rank = null;
    } else if (i > 0 && rankedRows[i - 1].sortKey === row.sortKey) {
      row.rank = rankedRows[i - 1].rank;
    } else {
      row.rank = i + 1;
    }
    byAppId.set(row.app.id, {
      complete: true,
      raw: row.raw,
      normalized: row.normalized,
      weighted: row.weighted,
      score: row.score,
      rank: row.rank,
    });
  }

  return {
    criteria: safeCriteria,
    totalBobot,
    validWeights,
    extremumByCriterion,
    hasZeroCost,
    byAppId,
    rankedRows,
    incompleteVerifiedCount,
  };
}
