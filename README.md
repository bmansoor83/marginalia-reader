# Marginalia reader

**Free for personal use. Commercial use requires a separate paid license.** You can inspect, run and modify this source-available reader for personal reading, study or hobby development. A business using it internally, a tutor using it with paying clients, or a company hosting it as a service needs a commercial license before use. The fee and terms are agreed directly with the licensor. [Personal Use License](LICENSE) · [Marginalia maintainer](https://github.com/bmansoor83)

Marginalia is a private EPUB reader for one person on one computer. It saves your books and reading progress on your disk. The prepared demo shows semantic zoom and reading help with citations.

## Get started

Extract the ZIP and open PowerShell in the `marginalia-reader` folder. Use Node.js 22.13 or newer and a browser on this computer. Choose a private library outside the extracted folder so you can replace the application without moving your data.

```powershell
$env:EBOOK_DATA_DIR = Join-Path $env:LOCALAPPDATA 'Marginalia\reader-library'
npm ci --no-audit --no-fund
npm run demo:install
npm run build
npm start
```

Open the private link printed in your terminal within five minutes. The reader listens on `http://127.0.0.1:4380`. Keep the pairing link private. If it expires, open a second terminal in the same folder, set the same `EBOOK_DATA_DIR` and run `npm run owner -- pair`. A previously paired browser can open the loopback address directly. Use `npm run owner -- revoke` to clear saved browser sessions and local credentials.

Open *The Map of Quiet Tides* from your library. Try **Reading help → Recap this scene** or change the **Story detail** slider to see prepared summaries at different levels. The demo starts marked as read so you can explore the full set of summaries. **Try the sample book** opens a different original story for plain reading. Use **Add an EPUB** to import a reflowable DRM-free EPUB of your own. Setup, the prepared demo, and importing and reading a book work without a model key. Configured live generation can send eligible passages to the model provider when requested.

If you already have a copy of the separate nine-book prepared shelf, stop the reader and keep the same `EBOOK_DATA_DIR`. Run `npm run shelf:install -- 'C:/Books/gcse-prepared-shelf.zip'`, substituting the path to your archive, then restart the reader.

## Back up your library

Stop the reader and any scripts using it. Copy the full `EBOOK_DATA_DIR` directory to private backup storage, including the EPUBs, SQLite database and any SQLite sidecar files. Exclude `.owner-access` so the backup carries books and progress without browser credentials. Keep any model key separately in your secret storage.

To restore, copy the backup into a fresh directory, set `EBOOK_DATA_DIR` to that directory, and run `npm start` with the same version. Pair again and confirm the books open and the bookmark and reading boundary match. Keep the original folder until you finish checking the restore.

## Checks

Run `npm run typecheck` and `npm test` from the extracted source. After building, `npm run test:owner-http` checks pairing and private routes against a separate temporary library. These checks use no model key. Both sample EPUBs are original Marginalia stories.

Local setup was verified on Windows with desktop Chromium. See [the source manifest](SOURCE-MANIFEST.json) for the archive's file checksums.
