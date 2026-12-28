// Files a Linux server or a browser could run; they must not be stored in the public file buckets.
// Windows, macOS and Android programs (.exe, .msi, .dmg, .apk) are allowed on purpose.
// Storage enforces the same pattern (policy "block insecure files"): change both together.
export const BLOCKED_FILE =
  /\.(php\d*|phps|pht|phtml|phar|s?html?|xht(ml)?|mht(ml)?|svgz?|[cm]?[jt]sx?|vue|aspx?|ashx|asmx|jspx?|cfm|cgi|pl|pyw?|rb|lua|sh|bash|zsh|command|htaccess|jar|deb|rpm)[^a-z0-9]*$/i;

export function blockedNames(files: FileList) {
  return Array.from(files, (f) => f.name).filter((n) => BLOCKED_FILE.test(n)).join(", ");
}
