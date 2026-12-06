'use strict';

// A result's `metadata` (#389): the one owner of its fields and their default,
// for the store, the runner and the JUnit export.

const { isPlainObject } = require('../util/is-plain-object');

// The fields a run keeps across finalizes. `timestamp` is not one: every
// finalize writes its own.
const METADATA_FIELDS = Object.freeze(['app_version', 'device_model', 'api_level', 'environment']);

const UNKNOWN = 'unknown';

// Every field, from `valueOf(field)`; one without a value is 'unknown'.
const allFields = (valueOf) => Object.fromEntries(METADATA_FIELDS.map((field) => [field, valueOf(field) || UNKNOWN]));

// All the fields of a writer that supplies each of them, as `glight run` does.
function completeMetadata(partial) {
  return allFields((field) => partial[field]);
}

// The metadata a finalize writes: per field the supplied value, else the one
// the run already recorded, else 'unknown'. A supplied 'unknown' is a value.
function resolveMetadata(supplied, recorded) {
  return {
    ...allFields((field) => supplied[field] || (recorded && recorded[field])),
    timestamp: supplied.timestamp || new Date().toISOString(),
  };
}

// The kept fields of a result file's metadata, or null when it has none. Only
// strings: an older or hand-edited file must not break the next finalize.
function recordedMetadata(metadata) {
  if (!isPlainObject(metadata)) return null;
  const kept = METADATA_FIELDS.filter((field) => typeof metadata[field] === 'string' && metadata[field] !== '');
  return kept.length ? Object.fromEntries(kept.map((field) => [field, metadata[field]])) : null;
}

module.exports = { METADATA_FIELDS, completeMetadata, resolveMetadata, recordedMetadata };
