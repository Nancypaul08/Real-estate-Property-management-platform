"use strict";

const { createApplication } = require("./app");

const port = Number(process.env.PORT || 3000);
const host = process.env.HOST || "0.0.0.0";
const productionSettings = ["ADMIN_EMAIL", "ADMIN_PASSWORD", "DEMO_PASSWORD", "DATABASE_PATH"];
const missingProductionSettings = process.env.NODE_ENV === "production"
  ? productionSettings.filter((name) => !process.env[name]?.trim())
  : [];

if (missingProductionSettings.length) {
  console.error(`Missing required production environment variables: ${missingProductionSettings.join(", ")}.`);
  process.exit(1);
}

const app = createApplication({
  databasePath: process.env.DATABASE_PATH,
  adminEmail: process.env.ADMIN_EMAIL,
  adminPassword: process.env.ADMIN_PASSWORD,
  demoPassword: process.env.DEMO_PASSWORD || "demo123",
});

app.server.listen(port, host, () => {
  console.log(`PropertyPro is running at http://localhost:${port}`);
  if (!process.env.ADMIN_EMAIL || !process.env.ADMIN_PASSWORD) {
    console.warn("Admin access is disabled. Set ADMIN_EMAIL and ADMIN_PASSWORD (12+ characters) to provision an administrator.");
  }
  if (!process.env.DEMO_PASSWORD) {
    console.warn("Seed accounts use the local demo password demo123. Set DEMO_PASSWORD before sharing this server.");
  }
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    app.close().then(() => process.exit(0), (error) => {
      console.error("Could not close the PropertyPro database:", error);
      process.exit(1);
    });
  });
}
