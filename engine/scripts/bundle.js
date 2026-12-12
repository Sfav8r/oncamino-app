/* Builds dist/oncamino-engine.js: the engine and its route data as one browser file (window.OCEngine). */
"use strict";
var fs = require("fs"), path = require("path"), root = path.join(__dirname, "..");
var rd = function (f) { return fs.readFileSync(path.join(root, f), "utf8"); };
var data = JSON.parse(rd("data/route-frances.json"));
var out = "/* OnCamino planner engine (built from github.com/Sfav8r/oncamino-app, engine/). Do not edit here. */\n" +
  "(function(){\"use strict\";var M={};\n" +
  "M.route=(function(){var module={exports:{}};" + rd("src/route.js") + "\nreturn module.exports;})();\n" +
  "M.plan=(function(){var module={exports:{}};" + rd("src/plan.js") + "\nreturn module.exports;})();\n" +
  "M.notes=(function(){var module={exports:{}};" + rd("src/notes.js") + "\nreturn module.exports;})();\n" +
  "var E={Route:M.route.Route,data:" + JSON.stringify(data) + "};Object.keys(M.plan).forEach(function(k){E[k]=M.plan[k];});E.notes=M.notes.notes;\n" +
  "E.route=E.Route(E.data);window.OCEngine=E;})();\n";
fs.writeFileSync(path.join(root, "dist/oncamino-engine.js"), out);
console.log("dist/oncamino-engine.js", out.length, "bytes");
