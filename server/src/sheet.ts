import ExcelJS from 'exceljs';

/**
 * Turns an uploaded .xlsx/.xls/.csv buffer into { columns, rows }.
 * Row 1 is treated as the header row.
 */

export interface ParsedSheet {
  columns: string[];
  rows: Record<string, string>[];
}

export class SheetError extends Error {}

/** Minimal RFC 4180 parser — handles quoted fields, escaped quotes and CRLF. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const char = text[i];

    if (inQuotes) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += char;
      }
      continue;
    }

    if (char === '"') inQuotes = true;
    else if (char === ',') {
      row.push(field);
      field = '';
    } else if (char === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (char !== '\r') {
      field += char;
    }
  }

  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/** ExcelJS cells can be rich text, formulas, dates or hyperlinks — flatten them all. */
function cellToString(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'object') {
    const v = value as unknown as Record<string, unknown>;
    if ('text' in v && typeof v.text === 'string') return v.text;
    if ('result' in v) return String(v.result ?? '');
    if ('richText' in v && Array.isArray(v.richText)) {
      return (v.richText as { text: string }[]).map((part) => part.text).join('');
    }
    if ('hyperlink' in v && typeof v.hyperlink === 'string') return v.hyperlink;
    return '';
  }
  return String(value);
}

function assemble(grid: string[][], maxRows: number): ParsedSheet {
  const headerRow = grid.find((r) => r.some((c) => c.trim() !== ''));
  if (!headerRow) throw new SheetError('The file appears to be empty.');

  const columns = headerRow.map((h, i) => h.trim() || `Column ${i + 1}`);
  // Duplicate headers would silently overwrite each other in a row object.
  const seen = new Map<string, number>();
  const unique = columns.map((name) => {
    const count = seen.get(name) ?? 0;
    seen.set(name, count + 1);
    return count === 0 ? name : `${name} (${count + 1})`;
  });

  const body = grid.slice(grid.indexOf(headerRow) + 1);
  const rows: Record<string, string>[] = [];
  for (const cells of body) {
    if (!cells.some((c) => c.trim() !== '')) continue; // skip blank rows
    const row: Record<string, string> = {};
    unique.forEach((col, i) => {
      row[col] = (cells[i] ?? '').trim();
    });
    rows.push(row);
    if (rows.length >= maxRows) break;
  }

  if (rows.length === 0) throw new SheetError('No data rows found below the header row.');
  return { columns: unique, rows };
}

export async function parseSheet(
  buffer: Buffer,
  filename: string,
  maxRows: number,
): Promise<ParsedSheet> {
  const lower = filename.toLowerCase();

  if (lower.endsWith('.csv')) {
    return assemble(parseCsv(buffer.toString('utf8')), maxRows);
  }

  if (!lower.endsWith('.xlsx') && !lower.endsWith('.xls')) {
    throw new SheetError('Unsupported file type. Upload a .xlsx, .xls or .csv file.');
  }

  let workbook: ExcelJS.Workbook;
  try {
    workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
  } catch {
    throw new SheetError('That file could not be read as a spreadsheet.');
  }

  const sheet = workbook.worksheets[0];
  if (!sheet) throw new SheetError('The workbook has no sheets.');

  const grid: string[][] = [];
  sheet.eachRow({ includeEmpty: false }, (row) => {
    const cells: string[] = [];
    // row.values is 1-indexed with a leading hole; slice(1) drops it.
    const values = (row.values as ExcelJS.CellValue[]).slice(1);
    for (const value of values) cells.push(cellToString(value));
    grid.push(cells);
  });

  return assemble(grid, maxRows);
}

/**
 * Fills {{Column Name}} placeholders from a row. Matching is case- and
 * whitespace-insensitive so {{ name }} and {{Name}} both resolve. Unknown
 * placeholders collapse to an empty string rather than leaking braces.
 */
export function renderTemplate(template: string, row: Record<string, string>): string {
  const lookup = new Map<string, string>();
  for (const [key, value] of Object.entries(row)) {
    lookup.set(key.trim().toLowerCase(), value);
  }
  return template.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (_match, key: string) => {
    return lookup.get(String(key).trim().toLowerCase()) ?? '';
  });
}
