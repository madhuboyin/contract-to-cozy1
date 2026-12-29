import { androidAssociation } from '@/lib/navigation/askLink';

export const dynamic = 'force-dynamic';

export function GET() {
  return Response.json(androidAssociation(process.env.ANDROID_APP_LINK_SHA256), { headers: { 'Cache-Control': 'public, max-age=3600' } });
}
