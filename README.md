# Bookdrop

Self-hosted **ebook & audiobook** acquisition, conversion, and library manager designed to replace Readarr, Bindery, and Calibre upstream of **Audiobookshelf (ABS)**.

## Features

- **Dual-format tracking**: Track ebooks and audiobooks independently per book (`unmonitored`, `missing`, `queued`, `downloading`, `converting`, `importing`, `available`, `failed`).
- **Pluggable book metadata**: **Hardcover** GraphQL API (primary) + **Open Library** (keyless fallback).
- **Prowlarr + MyAnonaMouse (MAM) aware**: Interactive release search with Freeleech/VIP flag awareness, format scoring, polite rate limiting, and caching.
- **qBittorrent integration (H&R-safe)**: Separate categories (`bookdrop-ebooks`, `bookdrop-audiobooks`) and strict hardlink/copy imports so seeding torrents are never moved or deleted.
- **Built-in headless `ebook-convert`**: Bundled directly inside Bookdrop's Docker image. Supports `always_normalize` (run every ebook including `.epub -> .epub` through `ebook-convert` to fix broken spines/TOC/XHTML), `non_epub_only`, or `disabled`.
- **Audiobookshelf (ABS) native**: Writes ABS-compatible `metadata.json` + `cover.jpg` and triggers automatic ABS library scans via the ABS API.
- **Existing Library Backloader & Calibre Migration Tool**: Non-destructive backload scanner + dry-run migration tool to strip Calibre `(n)` folder IDs, merge case-duplicate authors, and archive Calibre leftovers safely to `_calibre_backup/`.

## Quick Start (Docker)

1. Edit `docker-compose.yml` to point `/downloads`, `/ebooks`, and `/audiobooks` at your NAS paths.
2. Start the container:

```bash
docker compose up -d --build
```

3. Open `http://localhost:8585`, configure **Admin → Settings** (Hardcover token, Prowlarr, qBittorrent, Audiobookshelf), and run **Import & Review** to import your existing libraries.

## Local Development

```bash
cp .env.example .env
npm install
npm run dev
```

- Web UI (Vite dev server): `http://localhost:5173`
- API server (Fastify): `http://localhost:8585`
- Tests: `npm test`
- Production build: `npm run build`
