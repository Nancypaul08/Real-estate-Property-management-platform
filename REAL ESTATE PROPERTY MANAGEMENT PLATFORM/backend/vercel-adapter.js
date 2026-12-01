"use strict";

const path = require("node:path");
const { createApplication } = require("./app");

const requiredEnvironment = ["ADMIN_EMAIL", "ADMIN_PASSWORD", "DEMO_PASSWORD"];

function createVercelHandler(env = process.env, options = {}) {
  let app;
  const missing = requiredEnvironment.filter((name) => !env[name]?.trim());

  const handler = (req, res) => {
    if (missing.length) {
      const body = JSON.stringify({
        error: `Missing required environment variables: ${missing.join(", ")}.`,
      });
      res.writeHead(503, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
        "Content-Length": Buffer.byteLength(body),
      });
      res.end(body);
      return;
    }

    app ||= createApplication({
      databasePath: options.databasePath || env.DATABASE_PATH || "/tmp/propertypro.sqlite3",
      webRoot: options.webRoot || path.resolve(process.cwd(), "REAL ESTATE PROPERTY MANAGEMENT PLATFORM"),
      adminEmail: env.ADMIN_EMAIL,
      adminPassword: env.ADMIN_PASSWORD,
      demoPassword: env.DEMO_PASSWORD,
      secureCookies: true,
    });
    app.handler(req, res);
  };

  return {
    handler,
    close() {
      return app?.close() || Promise.resolve();
    },
  };
}

module.exports = { createVercelHandler };
