import { apiDownload } from '@/lib/api';
import { passThroughDownload } from '@/lib/download';

/** "Download my data": streams the account's JSON export from the API to the browser. */
export async function GET() {
  return passThroughDownload(await apiDownload('/v1/me/export'), '/account');
}
