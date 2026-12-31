/** Routes belong to one adapter and are copied so callers cannot change them later. */
export type AdapterModelRoute = { model: string; collection: string; indexes?: readonly string[] };

export function createModelRouteLookup(routes: readonly AdapterModelRoute[]): (model: string) => AdapterModelRoute | undefined {
  const snapshot = routes.map(({ model, collection, indexes }) => ({ model, collection, indexes: indexes ? [...indexes] : undefined }));
  return (model) => snapshot.find((route) => route.model === model);
}
