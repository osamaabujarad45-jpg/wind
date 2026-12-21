// Phase 24: SME CSV Batch Parcel Dispatch parser & validator.
// Pure, offline-safe RFC-4180 CSV parser supporting Arabic/English headers, Palestinian phone normalization
// (059/056/+970/+972 & Arabic-Indic digits), Palestinian city aliases via place-normalize.ts, and 1..20 row bounds.
import { isServiceCity, PARCEL_PIECE_MAX, PARCEL_PIECE_MIN, serviceCities, type CityId } from './model.ts';
import { normalizeArabicDigits, normalizePlaceText, placeMatchesQuery } from './place-normalize.ts';

export const SME_BATCH_MIN_ROWS = 1;
export const SME_BATCH_MAX_ROWS = 20;
export const SME_BATCH_MAX_BYTES = 32_768;

const PARCEL_SIZES = new Set(['small', 'medium', 'large']);
const SIZE_ALIASES: Readonly<Record<string, 'small' | 'medium' | 'large'>> = {
  small: 'small', s: 'small', صغير: 'small', صغيره: 'small',
  medium: 'medium', m: 'medium', وسط: 'medium', متوسط: 'medium', متوسطه: 'medium',
  large: 'large', l: 'large', كبير: 'large', كبيره: 'large',
};
const PAYER_ALIASES: Readonly<Record<string, 'sender' | 'recipient'>> = {
  sender: 'sender', المرسل: 'sender', مرسل: 'sender',
  recipient: 'recipient', receiver: 'recipient', المستلم: 'recipient', مستلم: 'recipient',
};

export type BatchParcelRow = {
  rowNumber: number;
  pickupCity: CityId;
  dropoffCity: CityId;
  pickupNote: string;
  dropoffNote: string;
  detail: string;
  option: 'small' | 'medium' | 'large';
  pieceCount: number;
  recipientPhone: string;
  recipientName?: string;
  cashPayer: 'sender' | 'recipient';
};

export type BatchParcelRowError = {
  rowNumber: number;
  field: string;
  code: string;
};

export type BatchParcelParseResult = {
  ok: boolean;
  rows: BatchParcelRow[];
  errors: BatchParcelRowError[];
};

/** RFC-4180 CSV parser preserving Arabic text, quoted commas, doubled quotes, BOM, and CRLF/LF. */
export function parseCsvRows(raw: string): string[][] {
  const input = String(raw ?? '').replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && input[i + 1] === '\n') i++;
      row.push(field.trim());
      if (row.some(cell => cell.length > 0)) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  row.push(field.trim());
  if (row.some(cell => cell.length > 0)) rows.push(row);
  return rows;
}

/** Normalize Palestinian mobile numbers (059/056/+970/+972/00970/00972 + Arabic-Indic digits) to 10-digit 05XXXXXXXX. */
export function normalizePalestinianPhone(raw: string): string | null {
  const digits = normalizeArabicDigits(raw).replace(/[^\d+]/g, '');
  let local = digits;
  if (local.startsWith('+970')) local = '0' + local.slice(4);
  else if (local.startsWith('+972')) local = '0' + local.slice(4);
  else if (local.startsWith('00970')) local = '0' + local.slice(5);
  else if (local.startsWith('00972')) local = '0' + local.slice(5);
  else if (local.startsWith('970') && local.length === 12) local = '0' + local.slice(3);
  else if (local.startsWith('972') && local.length === 12) local = '0' + local.slice(3);
  else if (/^5[69]\d{7}$/.test(local)) local = '0' + local;
  return /^05[69]\d{7}$/.test(local) ? local : null;
}

/** Resolve a city cell (ID, English, Arabic, or Palestinian Arabizi alias) to an active West Bank CityId. */
export function resolveBatchCity(raw: string): CityId | null {
  const norm = normalizePlaceText(raw);
  if (!norm) return null;
  if (isServiceCity(norm)) return norm;
  for (const item of serviceCities) {
    if (placeMatchesQuery(`${item.id} ${item.en} ${item.ar}`, norm)) return item.id;
  }
  return null;
}

const HEADER_ALIASES: Readonly<Record<string, string>> = {
  pickup_city: 'pickupCity', pickupcity: 'pickupCity', from: 'pickupCity', من: 'pickupCity', مدينه_الاستلام: 'pickupCity',
  dropoff_city: 'dropoffCity', dropoffcity: 'dropoffCity', to: 'dropoffCity', الي: 'dropoffCity', مدينه_التسليم: 'dropoffCity',
  pickup_note: 'pickupNote', pickupnote: 'pickupNote', pickup: 'pickupNote', عنوان_الاستلام: 'pickupNote', الاستلام: 'pickupNote',
  dropoff_note: 'dropoffNote', dropoffnote: 'dropoffNote', dropoff: 'dropoffNote', عنوان_التسليم: 'dropoffNote', التسليم: 'dropoffNote',
  detail: 'detail', contents: 'detail', item: 'detail', الوصف: 'detail', المحتوي: 'detail',
  size: 'option', option: 'option', الحجم: 'option',
  pieces: 'pieceCount', piece_count: 'pieceCount', piececount: 'pieceCount', القطع: 'pieceCount', عدد_القطع: 'pieceCount',
  recipient_phone: 'recipientPhone', recipientphone: 'recipientPhone', phone: 'recipientPhone', هاتف_المستلم: 'recipientPhone', الهاتف: 'recipientPhone',
  recipient_name: 'recipientName', recipientname: 'recipientName', name: 'recipientName', اسم_المستلم: 'recipientName',
  cash_payer: 'cashPayer', cashpayer: 'cashPayer', payer: 'cashPayer', دافع_النقد: 'cashPayer',
};

function mapHeader(cell: string): string {
  const key = normalizePlaceText(cell).replace(/\s+/g, '_');
  return HEADER_ALIASES[key] ?? key;
}

/** Parse and validate an SME CSV batch of 1..20 parcel rows with deterministic per-row errors. */
export function parseBatchParcelCsv(
  csv: string,
  defaults: { defaultPickupCity?: CityId; defaultPickupNote?: string } = {},
): BatchParcelParseResult {
  if (typeof csv !== 'string' || !csv.trim()) {
    return { ok: false, rows: [], errors: [{ rowNumber: 0, field: 'csv', code: 'empty_csv' }] };
  }
  if (new TextEncoder().encode(csv).length > SME_BATCH_MAX_BYTES) {
    return { ok: false, rows: [], errors: [{ rowNumber: 0, field: 'csv', code: 'csv_too_large' }] };
  }
  const table = parseCsvRows(csv);
  if (table.length < 2) {
    return { ok: false, rows: [], errors: [{ rowNumber: 0, field: 'csv', code: 'missing_rows' }] };
  }
  const headers = table[0]!.map(mapHeader);
  const dataRows = table.slice(1);
  if (dataRows.length < SME_BATCH_MIN_ROWS || dataRows.length > SME_BATCH_MAX_ROWS) {
    return { ok: false, rows: [], errors: [{ rowNumber: 0, field: 'rows', code: 'batch_row_limit' }] };
  }

  const rows: BatchParcelRow[] = [];
  const errors: BatchParcelRowError[] = [];

  for (let i = 0; i < dataRows.length; i++) {
    const rowNumber = i + 2; // 1-indexed spreadsheet row (header is row 1)
    const cells = dataRows[i]!;
    const record: Record<string, string> = {};
    for (let c = 0; c < headers.length; c++) {
      const h = headers[c];
      if (h) record[h] = cells[c] ?? '';
    }

    const pickupCity = record.pickupCity ? resolveBatchCity(record.pickupCity) : (defaults.defaultPickupCity ?? null);
    if (!pickupCity) errors.push({ rowNumber, field: 'pickupCity', code: 'invalid_pickup_city' });

    const dropoffCity = resolveBatchCity(record.dropoffCity ?? '');
    if (!dropoffCity) errors.push({ rowNumber, field: 'dropoffCity', code: 'invalid_dropoff_city' });

    const pickupNote = (record.pickupNote || defaults.defaultPickupNote || '').trim();
    if (!pickupNote || pickupNote.length > 200) errors.push({ rowNumber, field: 'pickupNote', code: 'invalid_pickup_note' });

    const dropoffNote = (record.dropoffNote || '').trim();
    if (!dropoffNote || dropoffNote.length > 200) errors.push({ rowNumber, field: 'dropoffNote', code: 'invalid_dropoff_note' });

    const detail = (record.detail || '').trim();
    if (!detail || detail.length > 200) errors.push({ rowNumber, field: 'detail', code: 'invalid_detail' });

    const rawSize = normalizePlaceText(record.option || 'small');
    const option = SIZE_ALIASES[rawSize] ?? (PARCEL_SIZES.has(rawSize) ? (rawSize as 'small' | 'medium' | 'large') : null);
    if (!option) errors.push({ rowNumber, field: 'option', code: 'invalid_size' });

    const rawPieces = normalizeArabicDigits(record.pieceCount || '1').trim();
    const pieceCount = rawPieces ? Number(rawPieces) : 1;
    if (!Number.isInteger(pieceCount) || pieceCount < PARCEL_PIECE_MIN || pieceCount > PARCEL_PIECE_MAX) {
      errors.push({ rowNumber, field: 'pieceCount', code: 'invalid_piece_count' });
    }

    const recipientPhone = normalizePalestinianPhone(record.recipientPhone || '');
    if (!recipientPhone) errors.push({ rowNumber, field: 'recipientPhone', code: 'invalid_recipient_phone' });

    const recipientName = (record.recipientName || '').trim();
    if (recipientName.length > 60) errors.push({ rowNumber, field: 'recipientName', code: 'invalid_recipient_name' });

    const rawPayer = normalizePlaceText(record.cashPayer || 'sender');
    const cashPayer = PAYER_ALIASES[rawPayer] ?? null;
    if (!cashPayer) errors.push({ rowNumber, field: 'cashPayer', code: 'invalid_cash_payer' });

    if (pickupCity && dropoffCity && pickupNote && dropoffNote && detail && option && recipientPhone && cashPayer && Number.isInteger(pieceCount) && pieceCount >= PARCEL_PIECE_MIN && pieceCount <= PARCEL_PIECE_MAX && recipientName.length <= 60) {
      rows.push({
        rowNumber,
        pickupCity,
        dropoffCity,
        pickupNote,
        dropoffNote,
        detail,
        option,
        pieceCount,
        recipientPhone,
        ...(recipientName ? { recipientName } : {}),
        cashPayer,
      });
    }
  }

  return { ok: errors.length === 0 && rows.length === dataRows.length, rows, errors };
}
