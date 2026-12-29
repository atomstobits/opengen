import { docsPriceModels } from '../../home-price-data';

export const dynamic = 'force-static';
/** A model leaves the comparator within an hour of its closing. */
export const revalidate = 3600;

export function GET() {
  return Response.json(docsPriceModels(), {
    headers: {
      'X-Robots-Tag': 'noindex',
      'Cache-Control': 'public, max-age=60, s-maxage=300',
    },
  });
}
