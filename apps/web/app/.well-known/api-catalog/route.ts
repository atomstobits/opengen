import {
  API_CATALOG_CONTENT_TYPE,
  buildApiCatalogDocument,
  wellKnownJsonResponse,
  wellKnownOptionsResponse,
} from '../discovery';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function GET() {
  return wellKnownJsonResponse(buildApiCatalogDocument(), 'GET', {
    contentType: API_CATALOG_CONTENT_TYPE,
  });
}

export function HEAD() {
  return wellKnownJsonResponse(buildApiCatalogDocument(), 'HEAD', {
    contentType: API_CATALOG_CONTENT_TYPE,
  });
}

export function OPTIONS() {
  return wellKnownOptionsResponse();
}
