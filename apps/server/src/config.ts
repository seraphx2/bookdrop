import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..', '..', '..');

export const envConfig = {
  port: Number.parseInt(process.env.PORT || '8585', 10),
  opdsPort: Number.parseInt(process.env.OPDS_PORT || '8586', 10),
  host: process.env.HOST || '0.0.0.0',
  nodeEnv: process.env.NODE_ENV || 'development',
  configDir: path.resolve(process.env.CONFIG_DIR || path.join(repoRoot, 'config')),
  webDistDir: path.resolve(repoRoot, 'apps', 'web', 'dist'),
  version: '0.1.0',

  // Optional initial bootstrap defaults from environment
  defaults: {
    ebooksDir: process.env.EBOOKS_DIR || '',
    audiobooksDir: process.env.AUDIOBOOKS_DIR || '',
    downloadsDir: process.env.DOWNLOADS_DIR || '',
    ebookConvertPath: process.env.EBOOK_CONVERT_PATH || '',
    hardcoverApiToken: process.env.HARDCOVER_API_TOKEN || '',
    prowlarrUrl: process.env.PROWLARR_URL || '',
    prowlarrApiKey: process.env.PROWLARR_API_KEY || '',
    qbitUrl: process.env.QBITTORRENT_URL || '',
    qbitUsername: process.env.QBITTORRENT_USERNAME || '',
    qbitPassword: process.env.QBITTORRENT_PASSWORD || '',
    absUrl: process.env.AUDIOBOOKSHELF_URL || '',
    absApiKey: process.env.AUDIOBOOKSHELF_API_KEY || '',
  },
};
