import { appleAssociation } from '@/lib/navigation/askLink';

// Read at request time: the team ID is set on the deployment, not at build.
export const dynamic = 'force-dynamic';

export function GET() {
  return Response.json(appleAssociation(process.env.APPLE_TEAM_ID), { headers: { 'Cache-Control': 'public, max-age=3600' } });
}
