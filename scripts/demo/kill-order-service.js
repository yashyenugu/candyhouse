// Used by kill-order-service-mid-checkout.sh (after `yarn install` in scripts/).
const path = require("path");
require("ts-node").register({ project: path.join(__dirname, "..", "tsconfig.json") });
require("./kill-order-service.ts");
