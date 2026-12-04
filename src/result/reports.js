'use strict';

// The reports mauto renders from finalized result files, in the order
// `mauto run` writes them (#437). The one place a format is wired: what
// `mauto result export --format` accepts, the flags `mauto run` checks and
// writes, and the `data` keys that carry each written path all derive from it.
// Adding a format is one entry here, plus its explicit commander option on
// `mauto run` (src/cli.js) and its key in RUN_DATA_KEYS (src/run/summary.js),
// which is frozen and changes only deliberately.
//
// Each entry:
//   format       the `result export --format` value; also the prepareRun
//                input naming the flag's raw value (`junit`, `html`)
//   flag         the `mauto run` flag (`--junit`)
//   option       the replayAndFinalize input carrying the checked path
//   dataKey      the `mauto run` data key carrying the written path
//   documentKey  the `result export` data key carrying the document when
//                there is no --out
//   label        the name a failed write's message gives the report
//   render(projectRoot, results) -> { document, counts }
//                counts is {suites, tests, failures, skipped}, the same for
//                every format.

const { toJUnit } = require('./junit');
const { toHtml } = require('./html');
const { loadReportImages } = require('./report-images');
const { ownValue } = require('../util/own-key');

const REPORTS = Object.freeze([
  Object.freeze({
    format: 'junit',
    flag: '--junit',
    option: 'junitPath',
    dataKey: 'junit_path',
    documentKey: 'xml',
    label: 'JUnit',
    render(projectRoot, results) {
      const { xml, ...counts } = toJUnit(results);
      return { document: xml, counts };
    },
  }),
  Object.freeze({
    format: 'html',
    flag: '--html',
    option: 'htmlPath',
    dataKey: 'html_path',
    documentKey: 'html',
    label: 'HTML',
    render(projectRoot, results) {
      // The screenshots the report embeds, read from the workspace.
      const { html, ...counts } = toHtml(results, { images: loadReportImages(projectRoot, results) });
      return { document: html, counts };
    },
  }),
]);

const BY_FORMAT = Object.freeze(Object.fromEntries(REPORTS.map((r) => [r.format, r])));

// The formats `mauto result export --format` accepts, in registry order.
const REPORT_FORMATS = Object.freeze(REPORTS.map((r) => r.format));

// The registry entry for a user-given format, or undefined when there is none.
const reportFor = (format) => ownValue(BY_FORMAT, format);

module.exports = { REPORTS, REPORT_FORMATS, reportFor };
