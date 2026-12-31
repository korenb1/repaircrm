"use client";
// Export / Import button pair for the Settings → Directories reference lists
// and the Catalog page.
// Owns the hidden file input, the busy state and the result/error feedback;
// the actual sheet shape is supplied by the parent through `onExport`/`onImport`.
//
// Feedback goes to a Snackbar rather than an inline Alert because these buttons
// sit in narrow column headers — errors like "re-save as .xlsx" need the width.

import { useRef, useState } from "react";
import { Alert, Button, CircularProgress, Snackbar, Stack } from "@mui/material";
import FileDownloadOutlinedIcon from "@mui/icons-material/FileDownloadOutlined";
import FileUploadOutlinedIcon from "@mui/icons-material/FileUploadOutlined";
import { useT } from "@/lib/i18n/context";
import { fmt } from "@/lib/i18n";
import {
  MAX_IMPORT_BYTES,
  MAX_IMPORT_ROWS,
  XlsxReadError,
  XlsxTooLargeError,
  XlsxTooManyRowsError,
  readXlsxMatrix,
  timestampedFileName,
  writeXlsxFile,
} from "@/lib/xlsx";
import type { ImportResult } from "@/lib/catalog-io";

type Feedback = { severity: "success" | "info" | "error"; text: string };

export default function CatalogIoButtons({
  fileBase,
  sheetName,
  headers,
  onExport,
  onImport,
  formatImported,
  skippedText,
}: {
  // Download name stem — a date is appended: "device-catalog-2026-08-23.xlsx".
  fileBase: string;
  sheetName: string;
  headers: string[];
  onExport: () => Promise<string[][]>;
  onImport: (matrix: string[][]) => Promise<ImportResult>;
  // Turns a successful result into the confirmation message.
  formatImported: (result: ImportResult) => string;
  // Why rows were skipped, with {count} and {rows}; default: an empty parent column.
  skippedText?: string;
}) {
  const T = useT();
  const IO = T.settings.io;
  const fileRef = useRef<HTMLInputElement>(null);

  const [busy, setBusy] = useState<"export" | "import" | null>(null);
  const [feedback, setFeedback] = useState<Feedback | null>(null);

  async function runExport() {
    if (busy) return;
    setBusy("export");
    setFeedback(null);
    try {
      const rows = await onExport();
      if (rows.length === 0) {
        setFeedback({ severity: "info", text: IO.nothingToExport });
        return;
      }
      await writeXlsxFile(timestampedFileName(fileBase), sheetName, headers, rows);
    } catch (e: unknown) {
      setFeedback({
        severity: "error",
        text: fmt(IO.errFailed, { message: e instanceof Error ? e.message : String(e) }),
      });
    } finally {
      setBusy(null);
    }
  }

  async function runImport(files: FileList | null) {
    if (!files || files.length === 0 || busy) return;
    const file = files[0];
    setBusy("import");
    setFeedback(null);
    try {
      const matrix = await readXlsxMatrix(file);
      const result = matrix.length === 0 ? null : await onImport(matrix);
      if (!result || result.rows === 0) {
        setFeedback({ severity: "error", text: IO.errEmpty });
        return;
      }
      const parts = [formatImported(result)];
      if (result.skipped.length > 0) {
        parts.push(
          fmt(skippedText ?? IO.skipped, {
            count: result.skipped.length,
            // Cap the row list so a badly-shaped file can't produce a
            // thousand-number message.
            rows:
              result.skipped.slice(0, 20).join(", ") +
              (result.skipped.length > 20 ? " …" : ""),
          }),
        );
      }
      setFeedback({
        severity: result.skipped.length > 0 ? "info" : "success",
        text: parts.join(". "),
      });
    } catch (e: unknown) {
      const text =
        e instanceof XlsxTooLargeError
          ? fmt(IO.errTooLarge, { mb: Math.round(MAX_IMPORT_BYTES / (1024 * 1024)) })
          : e instanceof XlsxTooManyRowsError
            ? fmt(IO.errTooManyRows, { max: MAX_IMPORT_ROWS })
            : e instanceof XlsxReadError
              ? IO.errBadFile
              : fmt(IO.errFailed, {
                  message: e instanceof Error ? e.message : String(e),
                });
      setFeedback({ severity: "error", text });
    } finally {
      setBusy(null);
      // Allow re-picking the same file after a fix.
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  return (
    <>
      <Stack direction="row" spacing={0.5}>
        <Button
          size="small"
          disabled={busy !== null}
          startIcon={
            busy === "export" ? (
              <CircularProgress size={14} color="inherit" />
            ) : (
              <FileDownloadOutlinedIcon />
            )
          }
          onClick={runExport}
        >
          {IO.export}
        </Button>
        <Button
          size="small"
          disabled={busy !== null}
          startIcon={
            busy === "import" ? (
              <CircularProgress size={14} color="inherit" />
            ) : (
              <FileUploadOutlinedIcon />
            )
          }
          onClick={() => fileRef.current?.click()}
        >
          {IO.import}
        </Button>
        <input
          ref={fileRef}
          type="file"
          accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          hidden
          onChange={(e) => runImport(e.target.files)}
        />
      </Stack>

      <Snackbar
        open={feedback !== null}
        // Errors stay until dismissed; confirmations time out.
        autoHideDuration={feedback?.severity === "error" ? null : 6000}
        onClose={(_, reason) => {
          if (reason !== "clickaway") setFeedback(null);
        }}
        anchorOrigin={{ vertical: "bottom", horizontal: "center" }}
      >
        <Alert
          severity={feedback?.severity ?? "info"}
          variant="filled"
          onClose={() => setFeedback(null)}
          sx={{ maxWidth: 640 }}
        >
          {feedback?.text ?? ""}
        </Alert>
      </Snackbar>
    </>
  );
}
