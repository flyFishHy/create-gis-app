import { SpatialAnalysisError } from '../errors.js';
export async function fetchGeoJSON(url: string): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(url);
  } catch {
    throw new SpatialAnalysisError('FETCH_FAILED', 'Worker could not fetch the GeoJSON resource');
  }
  if (!response.ok) {
    throw new SpatialAnalysisError(
      'FETCH_FAILED',
      'GeoJSON request returned HTTP ' + response.status
    );
  }
  try {
    return await response.json();
  } catch (error) {
    if (error instanceof SyntaxError) {
      throw new SpatialAnalysisError('PARSE_FAILED', 'Worker could not parse GeoJSON as JSON');
    }
    throw new SpatialAnalysisError('FETCH_FAILED', 'Worker could not read the GeoJSON response');
  }
}
