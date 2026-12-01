"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { after, before, test } = require("node:test");
const { createApplication } = require("../app");
const { createVercelHandler } = require("../vercel-adapter");

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "propertypro-test-"));
const adminEmail = "admin@propertypro.test";
const adminPassword = "test-admin-password-2026";
let app;
let origin;
let adminCookie;
let ownerCookie;
let buyerCookie;
let createdPropertyId;
const databasePath = path.join(tempDir, "test.sqlite3");
const appOptions = {
  databasePath,
  webRoot: path.resolve(__dirname, "../.."),
  adminEmail,
  adminPassword,
  demoPassword: "test-demo-password",
  secureCookies: false,
};

async function request(route, { method = "GET", cookie, body } = {}) {
  const headers = {};
  if (cookie) headers.Cookie = cookie;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch(`${origin}${route}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const payload = await response.json();
  return { response, payload };
}

async function login(email, password, role) {
  const { response, payload } = await request("/api/auth/login", {
    method: "POST",
    body: { email, password, role },
  });
  assert.equal(response.status, 200, JSON.stringify(payload));
  return response.headers.get("set-cookie").split(";")[0];
}

before(async () => {
  app = createApplication(appOptions);
  await new Promise((resolve) => app.server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${app.server.address().port}`;
  adminCookie = await login(adminEmail, adminPassword, "admin");
  ownerCookie = await login("vendor@propertypro.demo", "test-demo-password", "owner");
  buyerCookie = await login("user@propertypro.demo", "test-demo-password", "user");
});

after(async () => {
  await app.close();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

test("serves the app and returns only approved listings to guests", async () => {
  const page = await fetch(origin);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /PropertyPro/);
  const health = await request("/api/health");
  assert.equal(health.response.status, 200);
  assert.deepEqual(health.payload, { status: "ok" });
  const ownerDashboard = await fetch(`${origin}/owner/`);
  assert.equal(ownerDashboard.status, 200);
  assert.match(ownerDashboard.url, /\/owner\/dashboard\.html$/);
  assert.match(await ownerDashboard.text(), /Owner Dashboard/);
  const buyerDashboard = await fetch(`${origin}/user/`);
  assert.equal(buyerDashboard.status, 200);
  assert.match(buyerDashboard.url, /\/user\/dashboard\.html$/);
  assert.match(await buyerDashboard.text(), /Buyer Dashboard|My Dashboard/);
  const adminDashboard = await fetch(`${origin}/admin/`);
  assert.equal(adminDashboard.status, 200);
  assert.match(adminDashboard.url, /\/admin\/dashboard\.html$/);
  assert.match(await adminDashboard.text(), /Admin Dashboard/);
  assert.equal((await fetch(`${origin}/backend/app.js`)).status, 404);
  const { response, payload } = await request("/api/bootstrap");
  assert.equal(response.status, 200);
  assert.ok(payload.properties.length > 0);
  assert.ok(payload.properties.every((property) => ["Approved", "Available"].includes(property.status)));
  assert.equal(payload.user, null);
});

test("persists registrations and rejects attempts to create an administrator", async () => {
  const registration = await request("/api/auth/register", {
    method: "POST",
    body: { name: "New Buyer", email: "new@example.test", phone: "1234567890", password: "a-secure-password", role: "user" },
  });
  assert.equal(registration.response.status, 201);
  assert.equal(registration.payload.user.role, "user");
  assert.match(registration.response.headers.get("set-cookie"), /HttpOnly/);
  const denied = await request("/api/auth/register", {
    method: "POST",
    body: { name: "Not Admin", email: "fake-admin@example.test", phone: "1234567890", password: "a-secure-password", role: "admin" },
  });
  assert.equal(denied.response.status, 400);
});

test("owners can create pending properties, but only admins can approve them", async () => {
  const created = await request("/api/properties", {
    method: "POST",
    cookie: ownerCookie,
    body: { id: "created-by-test", title: "Test Garden Home", location: "Mathura, Uttar Pradesh", price: 2500000, status: "Approved" },
  });
  assert.equal(created.response.status, 201);
  assert.equal(created.payload.property.status, "Pending");
  assert.equal(Object.hasOwn(created.payload.property, "isSample"), false);
  createdPropertyId = created.payload.property.id;
  const ownerProperties = await request("/api/bootstrap", { cookie: ownerCookie });
  assert.ok(ownerProperties.payload.properties.some((property) => property.id === createdPropertyId && property.status === "Pending"));

  const ownerApproval = await request(`/api/properties/${createdPropertyId}`, {
    method: "PATCH",
    cookie: ownerCookie,
    body: { status: "Approved" },
  });
  assert.equal(ownerApproval.response.status, 200);
  assert.equal(ownerApproval.payload.property.status, "Pending");

  const approval = await request(`/api/properties/${createdPropertyId}`, {
    method: "PATCH",
    cookie: adminCookie,
    body: { status: "Approved" },
  });
  assert.equal(approval.response.status, 200);
  assert.equal(approval.payload.property.status, "Approved");
  const publicListings = await request("/api/properties");
  assert.ok(publicListings.payload.properties.some((property) => property.id === createdPropertyId));
});

test("buyers can inquire and book, while other accounts cannot read buyer records", async () => {
  const inquiry = await request("/api/inquiries", {
    method: "POST",
    cookie: buyerCookie,
    body: { propertyId: createdPropertyId, message: "I would like to schedule a visit.", phone: "9876543210", visitDate: "2027-01-15", visitTime: "10:00 AM" },
  });
  assert.equal(inquiry.response.status, 201);
  assert.equal(inquiry.payload.inquiry.status, "New");
  assert.ok(inquiry.payload.booking);
  assert.equal(inquiry.payload.booking.status, "Pending");

  const buyerData = await request("/api/bootstrap", { cookie: buyerCookie });
  assert.equal(buyerData.payload.inquiries.length, 2);
  const ownerData = await request("/api/bootstrap", { cookie: ownerCookie });
  assert.equal(ownerData.payload.inquiries.length, 2);
  assert.ok(ownerData.payload.properties.some((property) => property.id === "property-303"));
  const adminData = await request("/api/admin/summary", { cookie: adminCookie });
  assert.equal(adminData.response.status, 200);
  assert.equal(adminData.payload.inquiries, 2);

  const anonymousCreate = await request("/api/inquiries", {
    method: "POST",
    body: { propertyId: createdPropertyId, message: "No session should be denied." },
  });
  assert.equal(anonymousCreate.response.status, 401);
});

test("owner cannot mutate another owner's property and sessions can be cleared", async () => {
  const foreignUpdate = await request("/api/properties/property-302", {
    method: "PATCH",
    cookie: ownerCookie,
    body: { title: "Unauthorized update", location: "Mathura", price: 1 },
  });
  assert.equal(foreignUpdate.response.status, 403);
  const logout = await request("/api/auth/logout", { method: "POST", cookie: buyerCookie, body: {} });
  assert.equal(logout.response.status, 200);
  assert.match(logout.response.headers.get("set-cookie"), /Max-Age=0/);
});

test("records and accounts persist when the server restarts", async () => {
  await app.close();
  app = createApplication(appOptions);
  await new Promise((resolve) => app.server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${app.server.address().port}`;

  const { response, payload } = await request("/api/bootstrap", { cookie: adminCookie });
  assert.equal(response.status, 200);
  assert.ok(payload.properties.some((property) => property.id === createdPropertyId && property.status === "Approved"));
  assert.equal(payload.inquiries.length, 2);
  adminCookie = await login(adminEmail, adminPassword, "admin");
});

test("removing a property preserves related inquiry and booking history", async () => {
  const removed = await request(`/api/properties/${createdPropertyId}`, {
    method: "DELETE",
    cookie: ownerCookie,
    body: {},
  });
  assert.equal(removed.response.status, 200);

  const ownerData = await request("/api/bootstrap", { cookie: ownerCookie });
  const removedProperty = ownerData.payload.properties.find((property) => property.id === createdPropertyId);
  assert.equal(removedProperty.deleted, true);
  assert.equal(removedProperty.status, "Removed");
  assert.ok(ownerData.payload.inquiries.some((inquiry) => inquiry.propertyId === createdPropertyId));
  assert.ok(ownerData.payload.bookings.some((booking) => booking.propertyId === createdPropertyId));

  const publicListings = await request("/api/properties");
  assert.ok(!publicListings.payload.properties.some((property) => property.id === createdPropertyId));
});

test("Vercel handler serves API requests and blocks requests without deployment credentials", async () => {
  const missingConfig = createVercelHandler({}, {
    databasePath: ":memory:",
    webRoot: path.resolve(__dirname, "../.."),
  });
  const unavailableServer = http.createServer(missingConfig.handler);
  await new Promise((resolve) => unavailableServer.listen(0, "127.0.0.1", resolve));
  const unavailable = await fetch(`http://127.0.0.1:${unavailableServer.address().port}/api/health`);
  assert.equal(unavailable.status, 503);
  assert.match((await unavailable.json()).error, /ADMIN_EMAIL, ADMIN_PASSWORD, DEMO_PASSWORD/);
  await new Promise((resolve) => unavailableServer.close(resolve));

  const configured = createVercelHandler({
    ADMIN_EMAIL: "vercel-admin@propertypro.test",
    ADMIN_PASSWORD: "vercel-admin-password",
    DEMO_PASSWORD: "vercel-demo-password",
  }, {
    databasePath: ":memory:",
    webRoot: path.resolve(__dirname, "../.."),
  });
  const server = http.createServer(configured.handler);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/health`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { status: "ok" });
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await configured.close();
  }
});
