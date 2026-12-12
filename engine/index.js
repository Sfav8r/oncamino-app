/* OnCamino planner engine (Node and browser). */
"use strict";
var route = require("./src/route"), plan = require("./src/plan");
var out = { Route: route.Route };
Object.keys(plan).forEach(function (k) { out[k] = plan[k]; });
out.notes = require("./src/notes").notes;
module.exports = out;
