// node scripts/load/race-last-unit.js  (after `yarn install` in scripts/)
const path = require("path");
require("ts-node").register({ project: path.join(__dirname, "..", "tsconfig.json") });
require("./race-last-unit.ts");
