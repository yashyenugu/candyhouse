#!/bin/sh
# Needs the smoke stack running and `yarn install` done in scripts/.
cd "$(dirname "$0")" && exec node kill-order-service.js
