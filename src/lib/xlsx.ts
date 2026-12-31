// Browser-side .xlsx reading / writing for the Settings import-export buttons.
// Both libraries are pulled in with a dynamic import() so the parser/writer
// code stays out of the initial Settings bundle and only loads on first use.

export const MAX_IMPORT_BYTES = 10 * 1024 * 1024;
export const MAX_IMPORT_ROWS = 20_000;

// Thrown by readXlsxMatrix; the caller turns these into localized messages.
export class XlsxReadError extends Error {}
export class XlsxTooLargeError extends Error {}
export class XlsxTooManyRowsError extends Error {}

function cellToString(value: unknown): string {
  if (value == null) return "";
  if (value instanceof Date) {
    // Excel sometimes types a name like "12.5" as a date. Keep the calendar
    // day instead of a timezone-shifted ISO timestamp.
    const p = (n: number) => String(n).padStart(2, "0");
    return `${value.getFullYear()}-${p(value.getMonth() + 1)}-${p(value.getDate())}`;
  }
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  return String(value).trim();
}

// Reads the first sheet of an .xlsx file into a string matrix. Trailing empty
// cells are dropped from each row, so `row[i] ?? ""` is the safe accessor.
export async function readXlsxMatrix(file: File): Promise<string[][]> {
  if (file.size > MAX_IMPORT_BYTES) throw new XlsxTooLargeError();

  let data: unknown[][];
  try {
    const { readSheet } = await import("read-excel-file/browser");
    data = (await readSheet(file, { trim: true })) as unknown as unknown[][];
  } catch {
    // Legacy .xls, .csv renamed to .xlsx, corrupt archive, unknown sheet…
    throw new XlsxReadError();
  }

  // +1 for the header row.
  if (data.length > MAX_IMPORT_ROWS + 1) throw new XlsxTooManyRowsError();

  return data.map((row) => {
    const cells = row.map(cellToString);
    while (cells.length > 0 && cells[cells.length - 1] === "") cells.pop();
    return cells;
  });
}

// Writes a sheet and triggers the browser download. `headers` become a bold
// frozen first row; every body cell is written as text so values like "12.5"
// or "0123" survive the round trip unchanged. The last header repeats over any
// extra columns the rows have (category levels).
export async function writeXlsxFile(
  fileName: string,
  sheetName: string,
  headers: string[],
  rows: string[][],
): Promise<void> {
  const writeXlsx = (await import("write-excel-file/browser")).default;

  const width = rows.reduce((max, row) => Math.max(max, row.length), headers.length);
  const titles = Array.from({ length: width }, (_, i) => headers[i] ?? headers[headers.length - 1]);

  const data = [
    titles.map((h) => ({ value: h, fontWeight: "bold" as const, type: String })),
    ...rows.map((row) => titles.map((_, i) => ({ value: row[i] ?? "", type: String }))),
  ];

  await writeXlsx(data, {
    sheet: sheetName,
    stickyRowsCount: 1,
    columns: titles.map(() => ({ width: 24 })),
  }).toFile(fileName);
}

// "device-catalog-2026-08-23.xlsx"
export function timestampedFileName(base: string): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${base}-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}.xlsx`;
}
