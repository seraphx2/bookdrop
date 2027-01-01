# Bookdrop Roadmap

A living tracker of completed milestones, UI/UX streamlining items, planned features, and deployment tasks.

---

## Shipped & Verified (v0.1)

- [x] **Core Stack**: TypeScript monorepo (`@bookdrop/shared`, `@bookdrop/server`, `@bookdrop/web`), Fastify REST API, Node 24 built-in SQLite (`node:sqlite`), React + Tailwind v4.
- [x] **Metadata Providers**: Hardcover GraphQL (primary, public read-only PAT compatible) + Open Library (keyless fallback).
- [x] **Dual-Format Tracking**: Independent Ebook and Audiobook status & file tracking per book.
- [x] **Interactive Release Search (Prowlarr)**: Auto-discovers book/audiobook indexers, scores format/seeders/Freeleech/language, and provides non-destructive filters (Match author, English only, Freeleech only, format pills) with a collapsible filtered-out drawer.
- [x] **qBittorrent Integration (H&R-Safe)**: Category-separated grabs (`bookdrop-ebooks` / `bookdrop-audiobooks`), remote path mappings, and strict copy/hardlink imports that never move or delete seeding files.
- [x] **Bundled Headless `ebook-convert`**: Calibre 6.13.0 CLI baked into the Docker image, defaulting to `always_normalize` (`.epub -> .epub` + `*.original_epub` backup).
- [x] **Audiobookshelf (ABS) Integration**: Writes ABS-compatible `metadata.json` + `cover.jpg` on new imports and triggers automatic ABS library scans via API.
- [x] **Built-in OPDS 1.2 Server (`/opds`)**: All Ebooks, Recently Added, By Author, By Series, OpenSearch, cover images, direct EPUB downloads, optional Basic Auth (verified on PocketBook / KOReader).
- [x] **Existing Library Backloader & Interactive Enrich Modal**: Non-destructive scanner reading ABS `metadata.json` / `metadata.opf` / EPUB OPF, local cover serving, and field-by-field Hardcover comparison dialog (stored only in Bookdrop DB).
- [x] **Calibre Migration Tool (Dry-Run + Safe Execute)**: Preview & strip Calibre `(n)` folder suffixes, merge case-duplicate authors, organize loose root files, and archive Calibre leftovers to `_calibre_backup/`.
- [x] **Fast Local UI Iteration**: Vite HMR dev server (`npm run dev:web` on `:5173`) proxying `/api` and `/opds` to the running Docker backend (`:8787`).
- [x] **Live & Scheduled Disk Verification**: Single-book live disk check on Book Detail, 30-minute background file verifier, and automatic stale-root pruning on rescan.

---

## Up Next — UI & Workflow Streamlining

- [x] Global pointer cursors on buttons, selects, checkboxes, and accordions.
- [x] Discover & Add: Cross-reference existing library books with live format badges + hide no-author & no-cover stub entries by default.
- [x] Streamlined Admin & Focused Settings Sub-Nav: Pinned **Admin** to sidebar bottom, grouped Settings sub-nav with per-section dirty tracking + Save/Discard, moved Import/Review & Calibre Migration into Admin tabs, and distinct fuchsia/sky/emerald format vs. availability colors.
- [ ] Clarify **Monitored** vs **Wanted** terminology in the UI so manual tracking vs. active monitoring is unambiguous.
- [x] **Split Library Organize & Rename vs. One-Time Calibre Migration**: Separate ongoing template-based folder/filename normalization (ebooks + single/multi-part audiobooks, author case merges, loose file organization, non-EPUB conversion) from one-time Calibre cleanup (`(n)` ID stripping and `_calibre_backup/` archiving of `metadata.db`/`metadata.opf`/`.calnotes`/`.caltrash`).
- [ ] *(Add additional UI streamlining items here as we iterate.)*

---

## Planned Features

- [x] **1-Click Re-import & Local "Find in qBittorrent"**
  - **1-Click Re-import from Seed:** If a Bookdrop-grabbed book goes missing (or needs re-conversion), re-import directly from its still-seeding qBittorrent torrent (`qbit_hash` / `source_path`) without touching Prowlarr or re-downloading.
  - **Local "Find in qBittorrent" modal:** Search local seeding torrents (`GET /api/v2/torrents/info`, zero indexer traffic) by title/author (with an "All categories" toggle for pre-Bookdrop torrents) and import in one click.
  - **"Already seeding in qBit" banner** in Interactive Search to prevent accidentally re-downloading a torrent you already have.
- [ ] **Pluggable Multi-Client Download Clients**
  - Repeatable download client list adding **Transmission, Deluge, SABnzbd, and NZBGet** alongside qBittorrent (plus optional host/username pre-fill from Prowlarr).

- [ ] **Bookdrop as Single Metadata Source of Truth (Full Sync: DB → EPUB → ABS)**
  - **Initial ABS Sync/Import:** Pull existing curated metadata + `abs_item_id` links from ABS (`metadata.json` + ABS API) so Bookdrop starts 100% aligned with your current ABS library.
  - **Direct Metadata Editor + Hardcover Enrich:** Edit title, authors, series/position, year, publisher, ISBN, genres, description, and cover directly in Bookdrop.
  - **3-Way Push on Save:**
    1. Embed metadata + cover directly into the `.epub` via bundled `ebook-meta` (writes both EPUB 3 `belongs-to-collection` and `calibre:series` tags for KOReader/PocketBook/OPDS).
    2. Update the folder's `metadata.json` + `cover.jpg`.
    3. Push directly to Audiobookshelf via `PATCH /api/items/{absItemId}/media` (instant update, no Force Re-Scan needed, preserves all user reading progress & bookmarks).
- [ ] **Pluggable Multi-Instance Media Servers (ABS, Kavita, Komga, OPDS-only)**
  - Repeatable **Media Servers** list (not limited to one instance per type — e.g., multiple ABS instances, multiple Kavita instances, or any mix in tandem).
  - Each Root Folder can link to zero, one, or multiple `(serverId, libraryId)` targets, triggering library scans on new imports and targeted per-book/per-series refreshes on metadata edits (ABS `PATCH /api/items/{id}/media`, Kavita `POST /api/Series/scan` with `forceUpdate`, Komga `POST /api/v1/books/{id}/metadata/refresh`).
- [ ] **Multiple Named Root Folders (per media type + multi-target server links)**
  - Invisible when only 1 root per type is configured; unlocks Root Folder selection on Discover/Book Detail when 2+ roots exist (e.g., Adult vs. Kids Ebooks/Audiobooks, Comics/Manga, Tech), with per-root ABS library scan targets.
- [ ] **User Requesting System (Book-Native Jellyseerr/Overseerr)**
  - Friend/family request portal tailored for books & audiobooks (search Hardcover, see what's already available in Ebook/Audiobook, request missing format(s) without exposing admin/indexer controls).
  - **Delegated Multi-Server Auth (Jellyseerr-style):** Sign in directly with **Audiobookshelf** (`POST /login`), **Kavita** (`POST /api/Account/login`), or **Komga** (`GET /api/v2/users/me` Basic auth) — plus optional **OIDC / proxy auth** (Authentik/Authelia/Pocket ID) and a **local admin fallback** (for OPDS-only setups or when a media server is offline). Bookdrop never stores linked passwords; it links `(provider, serverId, externalUserId)` to a local user record for requests/preferences, maps upstream admin roles, and keeps **Admin** strictly admin-only while regular users get a personal **Settings** section.
  - Admin **Requests Queue** with one-click Approve → Interactive Search / Grab, Decline with note, and request status tracking (`Requested → Approved → Downloading → Available`).
- [ ] **Upcoming Release Monitoring (Opt-in per book & format)**
  - Two modes per book/format:
    - **Watch & Alert**: Periodically check Prowlarr (politely / release-date aware) and surface a *"Release Found"* badge in Bookdrop for manual grab.
    - **Strict Auto-Grab**: Only grab automatically when strict quality gates pass (exact author match, English, preferred format `EPUB`/`M4B`, min seeders, optional Freeleech-only).
- [ ] **Audiobook End-to-End Test & Polish**: Verify full grab → SeedNAS → `/audiobooks` → ABS scan flow for `.m4b` and multi-file `.mp3` audiobooks.
- [ ] **Audnexus Metadata Provider**: Optional audiobook enrichment (narrators, runtime, chapters, ASIN).
- [ ] **Light Novels, Manga & Comics Support**
  - **Light Novels:** Leverage existing `.epub` pipeline + optional **AniList** metadata provider + Prowlarr Literature/Nyaa.si support + dedicated Root Folder.
  - **Manga & Western Comics (`.cbz` / `.cbr`):** Third media type (`comic`) with volume/issue tracking, **`ComicInfo.xml`** embedding inside `.cbz` archives (skipping `ebook-convert`), **AniList / MangaUpdates / ComicVine / Metron** metadata providers, Prowlarr `7030` (Books/Comics) search, and Kavita/Komga scan triggers.
- [ ] **Dedicated Author & Series Views**: Browse library grouped by Author or Series (showing missing books in a series from Hardcover).
- [ ] **Run Calibre `(n)` Migration**: Execute dry-run verified cleanup on `B:\ebooks` & `B:\audiobooks` and verify ABS re-index.

---

## Deployment & Ops (TrueNAS)

- [ ] **Container Permissions (`PUID` / `PGID` / `umask`)**: Support running the container as TrueNAS `apps` UID/GID (`568:568`) and/or setting readable directory/file permissions automatically on import so ABS never hits `EACCES`.
- [x] **GitHub Actions GHCR Workflow**: Added `.github/workflows/image.yml` (runs typecheck/build/tests on PRs to `main`, publishes `ghcr.io/<owner>/bookdrop:latest` & `:sha-<commit>` on merge to `main`).
- [ ] **TrueNAS Compose / App Deployment**: Finalize production `docker-compose.yml` pointing directly at `/mnt/data-storage/media/...` and retire temporary `docker-compose.local.yml`.
