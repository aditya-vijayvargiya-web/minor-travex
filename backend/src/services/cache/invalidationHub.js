/* Lightweight publish-subscribe hub to invalidate in-memory L1 and travel caches
   on Mongoose mutations without creating circular dependencies between models and services. */

const listeners = {
  public: new Set(),
  departures: new Set(),
  users: new Set(),
  operators: new Set(),
  bookings: new Set(),
};

function onInvalidate(group, fn) {
  const bucket = listeners[group];
  if (!bucket || typeof fn !== 'function') return () => {};
  bucket.add(fn);
  return () => bucket.delete(fn);
}

function notifyInvalidate(group, docOrFilter) {
  const bucket = listeners[group];
  if (!bucket || bucket.size === 0) return;
  for (const fn of bucket) {
    try {
      fn(docOrFilter);
    } catch {
      /* never break Mongoose mutation hooks */
    }
  }
}

const MUTATING_DOC_OPS = ['save', 'deleteOne'];
const MUTATING_QUERY_OPS = ['findOneAndUpdate', 'updateOne', 'updateMany', 'deleteOne', 'deleteMany'];

function attachCacheInvalidation(schema, groups) {
  const list = Array.isArray(groups) ? groups : [groups];
  const trigger = (doc) => {
    for (const g of list) notifyInvalidate(g, doc);
  };

  for (const op of MUTATING_DOC_OPS) {
    schema.post(op, { document: true, query: false }, (doc) => trigger(doc));
  }
  for (const op of MUTATING_QUERY_OPS) {
    schema.post(op, { document: false, query: true }, function onQueryMutate(res) {
      trigger(res || this.getQuery?.());
    });
  }
  schema.post('insertMany', (docs) => trigger(docs));
}

module.exports = {
  onInvalidate,
  notifyInvalidate,
  attachCacheInvalidation,
};
