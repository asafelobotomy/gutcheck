// What went wrong, for uQ: warnings and errors with a code (uq/diag/gutcheck.toml says what each one
// means) and a record of every crash, which uQ's Settings › Problems shows. Without uQ the lines are
// ordinary ones on stderr. Requiring this file starts the crash records.
module.exports = require('./vendor/uq-diag/uq-diag').init('gutcheck', require('../package.json').version);
