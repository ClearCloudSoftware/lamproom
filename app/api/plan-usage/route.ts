import { connection } from 'next/server';
import { planUsageView } from '../../../packages/cli/src/plan-usage.ts';
import { dataDir, refused } from '../flows/local.ts';

/** Each installed agent CLI's subscription plan windows (`?refresh=1`: asked again once a minute old, not five). */
export async function GET(request: Request) {
  await connection();
  const no = refused(request);
  if (no) return no;
  return Response.json(await planUsageView(dataDir(), { refresh: new URL(request.url).searchParams.get('refresh') === '1' }));
}
