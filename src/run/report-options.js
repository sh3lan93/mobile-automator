'use strict';

// The `glight run` report options (--junit, --html), one per REPORTS entry
// (src/result/reports.js, #437). Registering them and reading their values
// back both go through reportOption, so an entry cannot have one without the
// other: a format added to the registry is a flag on `glight run` and its value
// reaches prepareRun.

const { Option } = require('commander');
const { REPORTS } = require('../result/reports');

const reportOption = (report) => new Option(`${report.flag} <path>`, report.description);

// Adds every report option to `command`, in registry order. Returns `command`.
function addReportOptions(command) {
  for (const report of REPORTS) command.addOption(reportOption(report));
  return command;
}

// The report values from parsed `glight run` options, keyed by format: the
// `reports` input of prepareRun. A flag not given is undefined.
function reportValues(opts) {
  return Object.fromEntries(REPORTS.map((report) => [report.format, opts[reportOption(report).attributeName()]]));
}

module.exports = { addReportOptions, reportValues };
