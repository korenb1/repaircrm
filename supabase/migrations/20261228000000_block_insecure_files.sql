-- Uploads go from the browser straight to storage, so the block has to live here too.
-- Restrictive: combined with AND on top of the buckets' existing insert policies.
-- Same pattern as src/lib/blocked-files.ts: change both together.
create policy "block insecure files" on storage.objects
  as restrictive for insert
  with check (
    bucket_id not in ('ticket-files', 'contact-files')
    or name !~* '\.(php\d*|phps|pht|phtml|phar|s?html?|xht(ml)?|mht(ml)?|svgz?|[cm]?[jt]sx?|vue|aspx?|ashx|asmx|jspx?|cfm|cgi|pl|pyw?|rb|lua|sh|bash|zsh|command|htaccess|jar|deb|rpm)[^a-z0-9]*$'
  );
