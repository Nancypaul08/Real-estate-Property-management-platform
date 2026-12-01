"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_BODY_BYTES = 3 * 1024 * 1024;
const HASH_BYTES = 64;

function hashPassword(password, salt = crypto.randomBytes(16).toString("hex")) {
  const hash = crypto.scryptSync(password, salt, HASH_BYTES).toString("hex");
  return { salt, hash };
}

function verifyPassword(password, salt, expectedHash) {
  if (!salt || !expectedHash) return false;
  const actual = crypto.scryptSync(password, salt, HASH_BYTES);
  const expected = Buffer.from(expectedHash, "hex");
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

function createApplication(options = {}) {
  const webRoot = path.resolve(options.webRoot || __dirname + "/..");
  const databasePath = options.databasePath || path.join(__dirname, "data", "propertypro.sqlite3");
  if (databasePath !== ":memory:") fs.mkdirSync(path.dirname(databasePath), { recursive: true });

  const db = new DatabaseSync(databasePath);
  db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE COLLATE NOCASE,
      phone TEXT NOT NULL DEFAULT '',
      role TEXT NOT NULL CHECK (role IN ('user', 'owner', 'admin')),
      status TEXT NOT NULL DEFAULT 'Active',
      registered_at TEXT NOT NULL,
      password_salt TEXT,
      password_hash TEXT
    );
    CREATE TABLE IF NOT EXISTS properties (
      id TEXT PRIMARY KEY,
      vendor_id TEXT NOT NULL REFERENCES users(id),
      status TEXT NOT NULL,
      created_at TEXT NOT NULL,
      data_json TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS inquiries (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id),
      vendor_id TEXT NOT NULL REFERENCES users(id),
      property_id TEXT NOT NULL,
      status TEXT NOT NULL,
      submitted_at TEXT NOT NULL,
      data_json TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS bookings (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id),
      vendor_id TEXT NOT NULL REFERENCES users(id),
      property_id TEXT NOT NULL,
      status TEXT NOT NULL,
      booking_date TEXT NOT NULL,
      visit_date TEXT NOT NULL,
      data_json TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS favorites (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      property_id TEXT NOT NULL,
      PRIMARY KEY (user_id, property_id)
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_properties_vendor ON properties(vendor_id);
    CREATE INDEX IF NOT EXISTS idx_properties_status ON properties(status);
    CREATE INDEX IF NOT EXISTS idx_inquiries_user ON inquiries(user_id);
    CREATE INDEX IF NOT EXISTS idx_inquiries_vendor ON inquiries(vendor_id);
    CREATE INDEX IF NOT EXISTS idx_bookings_user ON bookings(user_id);
    CREATE INDEX IF NOT EXISTS idx_bookings_vendor ON bookings(vendor_id);
    CREATE INDEX IF NOT EXISTS idx_sessions_expiry ON sessions(expires_at);
  `);

  seedDatabase(db, webRoot, options.demoPassword || "demo123");
  if (options.adminEmail && options.adminPassword) {
    provisionAdmin(db, options.adminEmail, options.adminPassword);
  }

  const authAttempts = new Map();
  const handler = async (req, res) => {
    setSecurityHeaders(res);
    try {
      const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
      if (url.pathname.startsWith("/api/")) {
        await handleApiRequest(req, res, url, db, authAttempts, options);
        return;
      }
      await serveStatic(req, res, url, webRoot);
    } catch (error) {
      if (!res.headersSent) sendJson(res, error.status || 500, {
        error: error.status ? error.message : "The server could not complete this request.",
      });
      if (!error.status) console.error("PropertyPro request failed:", error);
    }
  };
  const server = http.createServer(handler);

  return {
    server,
    handler,
    close() {
      return new Promise((resolve, reject) => {
        const finish = () => {
          try {
            db.close();
            resolve();
          } catch (error) {
            reject(error);
          }
        };
        if (server.listening) server.close(finish);
        else finish();
      });
    },
  };
}

function inTransaction(db, callback) {
  db.exec("BEGIN");
  try {
    const result = callback();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

function seedDatabase(db, webRoot, demoPassword) {
  const insertUser = db.prepare(`
    INSERT OR IGNORE INTO users (id, name, email, phone, role, status, registered_at, password_salt, password_hash)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const seedJson = (file, key) => {
    try {
      const value = JSON.parse(fs.readFileSync(path.join(webRoot, "data", file), "utf8"))[key];
      return Array.isArray(value) ? value : [];
    } catch {
      return [];
    }
  };

  const users = seedJson("users.json", "users");
  const existingUserCount = db.prepare("SELECT COUNT(*) AS count FROM users").get().count;
  if (existingUserCount === 0) {
    inTransaction(db, () => {
      users.forEach((user) => {
        if (!["user", "owner"].includes(user.role)) return;
        const credentials = hashPassword(demoPassword);
        insertUser.run(
          String(user.id), String(user.name), String(user.email).toLowerCase(), String(user.phone || ""),
          user.role, String(user.status || "Active"), String(user.registeredAt || new Date().toISOString()),
          credentials.salt, credentials.hash,
        );
      });
    });
  }

  if (db.prepare("SELECT COUNT(*) AS count FROM properties").get().count === 0) {
    const insert = db.prepare("INSERT OR IGNORE INTO properties (id, vendor_id, status, created_at, data_json) VALUES (?, ?, ?, ?, ?)");
    inTransaction(db, () => seedJson("properties.json", "properties").forEach((item) => {
      if (!db.prepare("SELECT id FROM users WHERE id = ? AND role = 'owner'").get(String(item.vendorId))) return;
      insert.run(String(item.id), String(item.vendorId), String(item.status || "Pending"), String(item.createdAt || new Date().toISOString()), JSON.stringify(item));
    }));
  }

  if (db.prepare("SELECT COUNT(*) AS count FROM inquiries").get().count === 0) {
    const insert = db.prepare("INSERT OR IGNORE INTO inquiries (id, user_id, vendor_id, property_id, status, submitted_at, data_json) VALUES (?, ?, ?, ?, ?, ?, ?)");
    inTransaction(db, () => seedJson("inquiries.json", "inquiries").forEach((item) => {
      const property = db.prepare("SELECT vendor_id FROM properties WHERE id = ?").get(String(item.propertyId));
      const user = db.prepare("SELECT id FROM users WHERE id = ? AND role = 'user'").get(String(item.userId));
      if (!property || !user) return;
      insert.run(String(item.id), String(item.userId), property.vendor_id, String(item.propertyId), String(item.status || "New"), String(item.submittedAt || new Date().toISOString()), JSON.stringify(item));
    }));
  }

  if (db.prepare("SELECT COUNT(*) AS count FROM bookings").get().count === 0) {
    const insert = db.prepare("INSERT OR IGNORE INTO bookings (id, user_id, vendor_id, property_id, status, booking_date, visit_date, data_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
    inTransaction(db, () => seedJson("bookings.json", "bookings").forEach((item) => {
      const property = db.prepare("SELECT vendor_id FROM properties WHERE id = ?").get(String(item.propertyId));
      const user = db.prepare("SELECT id FROM users WHERE id = ? AND role = 'user'").get(String(item.userId));
      if (!property || !user) return;
      insert.run(String(item.id), String(item.userId), property.vendor_id, String(item.propertyId), String(item.status || "Pending"), String(item.bookingDate || new Date().toISOString().slice(0, 10)), String(item.visitDate || ""), JSON.stringify(item));
    }));
  }
  db.prepare("DELETE FROM sessions WHERE expires_at <= ?").run(Date.now());
}

function provisionAdmin(db, emailValue, passwordValue) {
  const email = normalizeEmail(emailValue);
  const password = String(passwordValue);
  if (!isEmail(email) || password.length < 12 || password.length > 128) {
    throw new Error("ADMIN_EMAIL must be valid and ADMIN_PASSWORD must be 12-128 characters.");
  }
  const existing = db.prepare("SELECT id, role FROM users WHERE email = ?").get(email);
  if (existing && existing.role !== "admin") {
    throw new Error("ADMIN_EMAIL is already assigned to a non-admin account.");
  }
  const credentials = hashPassword(password);
  const id = existing?.id || crypto.randomUUID();
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO users (id, name, email, phone, role, status, registered_at, password_salt, password_hash)
    VALUES (?, 'PropertyPro Administrator', ?, '', 'admin', 'Active', ?, ?, ?)
    ON CONFLICT(email) DO UPDATE SET password_salt = excluded.password_salt, password_hash = excluded.password_hash, status = 'Active'
  `).run(id, email, now, credentials.salt, credentials.hash);
}

async function handleApiRequest(req, res, url, db, authAttempts, options) {
  if (req.method === "OPTIONS") {
    res.writeHead(204, { Allow: "GET, POST, PUT, PATCH, DELETE, OPTIONS" }).end();
    return;
  }

  const route = url.pathname.replace(/\/+$/, "") || "/";
  const method = req.method;
  if (route === "/api/health" && method === "GET") {
    db.prepare("SELECT 1").get();
    sendJson(res, 200, { status: "ok" });
    return;
  }
  const body = ["POST", "PUT", "PATCH", "DELETE"].includes(method) ? await readJson(req) : {};
  const user = currentUser(req, db);

  if (method !== "GET" && !isSameOrigin(req)) throw httpError(403, "Cross-origin requests are not allowed.");

  if (route === "/api/auth/me" && method === "GET") {
    sendJson(res, 200, { user: user ? publicUser(user) : null });
    return;
  }
  if (route === "/api/auth/register" && method === "POST") {
    const name = cleanText(body.name, 100);
    const email = normalizeEmail(body.email);
    const phone = cleanText(body.phone, 30);
    const password = String(body.password || "");
    const role = body.role;
    if (name.length < 2 || !isEmail(email) || password.length < 8 || password.length > 128 || phone.length < 7 || phone.length > 30) {
      throw httpError(400, "Provide a name, valid email, phone number, and password of at least 8 characters.");
    }
    if (!["user", "owner"].includes(role)) throw httpError(400, "Choose Buyer or Owner. Admin accounts are provisioned by the server.");
    if (db.prepare("SELECT 1 FROM users WHERE email = ?").get(email)) throw httpError(409, "An account with that email already exists.");
    const credentials = hashPassword(password);
    const newUser = { id: crypto.randomUUID(), name, email, phone, role, status: "Active", registeredAt: new Date().toISOString() };
    db.prepare(`
      INSERT INTO users (id, name, email, phone, role, status, registered_at, password_salt, password_hash)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(newUser.id, name, email, phone, role, "Active", newUser.registeredAt, credentials.salt, credentials.hash);
    setSessionCookie(res, createSession(db, newUser.id), options);
    sendJson(res, 201, { user: newUser });
    return;
  }
  if (route === "/api/auth/login" && method === "POST") {
    const clientKey = req.socket.remoteAddress || "unknown";
    const current = authAttempts.get(clientKey) || { count: 0, resetAt: 0 };
    if (current.resetAt < Date.now()) {
      current.count = 0;
      current.resetAt = Date.now() + 15 * 60 * 1000;
    }
    current.count += 1;
    authAttempts.set(clientKey, current);
    if (current.count > 30) throw httpError(429, "Too many sign-in attempts. Try again in 15 minutes.");

    const email = normalizeEmail(body.email);
    const password = String(body.password || "");
    const requestedRole = String(body.role || "");
    const account = db.prepare("SELECT * FROM users WHERE email = ?").get(email);
    const valid = password.length <= 128 && account && account.status === "Active" && verifyPassword(password, account.password_salt, account.password_hash);
    if (!valid || account.role !== requestedRole) throw httpError(401, "Email, password, or account type is incorrect.");
    authAttempts.delete(clientKey);
    setSessionCookie(res, createSession(db, account.id), options);
    sendJson(res, 200, { user: publicUser(account) });
    return;
  }
  if (route === "/api/auth/logout" && method === "POST") {
    const token = readCookie(req, "propertypro_session");
    if (token) db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(digest(token));
    clearSessionCookie(res, options);
    sendJson(res, 200, { ok: true });
    return;
  }

  if (route === "/api/bootstrap" && method === "GET") {
    sendJson(res, 200, makeBootstrap(db, user));
    return;
  }
  if (route === "/api/properties" && method === "GET") {
    sendJson(res, 200, { properties: getVisibleProperties(db, user) });
    return;
  }
  if (route === "/api/properties" && method === "POST") {
    requireRole(user, ["owner"]);
    const property = normalizeProperty(body, user, null);
    db.prepare("INSERT INTO properties (id, vendor_id, status, created_at, data_json) VALUES (?, ?, ?, ?, ?)")
      .run(property.id, user.id, property.status, property.createdAt, JSON.stringify(property));
    sendJson(res, 201, { property });
    return;
  }

  const propertyRoute = route.match(/^\/api\/properties\/([^/]+)$/);
  if (propertyRoute) {
    const id = decodeURIComponent(propertyRoute[1]);
    const existing = readProperty(db, id);
    if (method === "GET") {
      if (!existing || !canViewProperty(user, existing)) throw httpError(404, "Property not found.");
      sendJson(res, 200, { property: existing });
      return;
    }
    if (method === "PATCH" || method === "PUT") {
      if (!existing) throw httpError(404, "Property not found.");
      if (user?.role === "admin") {
        const status = cleanText(body.status, 20);
        if (!["Pending", "Approved", "Rejected", "Available", "Sold", "Rented"].includes(status)) throw httpError(400, "Invalid property status.");
        const updated = { ...existing, status, updatedAt: new Date().toISOString() };
        saveProperty(db, updated);
        sendJson(res, 200, { property: updated });
        return;
      }
      requireRole(user, ["owner"]);
      if (existing.vendorId !== user.id) throw httpError(403, "You can update only your own properties.");
      const updated = normalizeProperty(body, user, existing);
      saveProperty(db, updated);
      sendJson(res, 200, { property: updated });
      return;
    }
    if (method === "DELETE") {
      requireRole(user, ["owner", "admin"]);
      if (user.role !== "admin" && existing?.vendorId !== user.id) throw httpError(403, "You can remove only your own properties.");
      if (!existing) throw httpError(404, "Property not found.");
      saveProperty(db, {
        ...existing,
        deleted: true,
        status: "Removed",
        updatedAt: new Date().toISOString(),
      });
      db.prepare("DELETE FROM favorites WHERE property_id = ?").run(id);
      sendJson(res, 200, { ok: true });
      return;
    }
  }

  if (route === "/api/inquiries" && method === "POST") {
    requireRole(user, ["user"]);
    const property = readProperty(db, String(body.propertyId || ""));
    if (!property || !["Approved", "Available"].includes(property.status)) throw httpError(404, "This property is not available for inquiries.");
    const message = cleanText(body.message, 2000);
    const visitDate = String(body.visitDate || "");
    if (message.length < 5) throw httpError(400, "Please provide a message of at least 5 characters.");
    if (visitDate && !isDate(visitDate)) throw httpError(400, "Choose a valid viewing date.");
    const inquiry = {
      id: crypto.randomUUID(),
      propertyId: property.id,
      propertyTitle: property.title,
      vendorId: property.vendorId,
      userId: user.id,
      userEmail: user.email,
      name: user.name,
      email: user.email,
      phone: cleanText(body.phone || user.phone, 30),
      message,
      visitDate,
      visitTime: cleanText(body.visitTime, 30),
      inquiryType: cleanText(body.inquiryType, 30) || "General",
      submittedAt: new Date().toISOString(),
      status: "New",
    };
    let booking = null;
    if (visitDate) {
      booking = {
        id: crypto.randomUUID(),
        propertyId: property.id,
        propertyTitle: property.title,
        userId: user.id,
        userName: user.name,
        userEmail: user.email,
        vendorId: property.vendorId,
        bookingDate: new Date().toISOString().slice(0, 10),
        visitDate,
        status: "Pending",
      };
    }
    inTransaction(db, () => {
      db.prepare("INSERT INTO inquiries (id, user_id, vendor_id, property_id, status, submitted_at, data_json) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .run(inquiry.id, user.id, property.vendorId, property.id, inquiry.status, inquiry.submittedAt, JSON.stringify(inquiry));
      if (booking) {
        db.prepare("INSERT INTO bookings (id, user_id, vendor_id, property_id, status, booking_date, visit_date, data_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
          .run(booking.id, user.id, property.vendorId, property.id, booking.status, booking.bookingDate, booking.visitDate, JSON.stringify(booking));
      }
    });
    sendJson(res, 201, { inquiry, booking });
    return;
  }

  const inquiryRoute = route.match(/^\/api\/inquiries\/([^/]+)$/);
  if (inquiryRoute && method === "PATCH") {
    requireRole(user, ["owner", "admin"]);
    const inquiry = db.prepare("SELECT * FROM inquiries WHERE id = ?").get(decodeURIComponent(inquiryRoute[1]));
    if (!inquiry) throw httpError(404, "Inquiry not found.");
    if (user.role !== "admin" && inquiry.vendor_id !== user.id) throw httpError(403, "You can update inquiries for your properties only.");
    const status = cleanText(body.status, 20);
    if (!["New", "Reviewed", "Responded", "Closed"].includes(status)) throw httpError(400, "Invalid inquiry status.");
    const data = { ...JSON.parse(inquiry.data_json), status };
    db.prepare("UPDATE inquiries SET status = ?, data_json = ? WHERE id = ?").run(status, JSON.stringify(data), inquiry.id);
    sendJson(res, 200, { inquiry: data });
    return;
  }

  const bookingRoute = route.match(/^\/api\/bookings\/([^/]+)$/);
  if (bookingRoute && method === "PATCH") {
    requireRole(user, ["user", "owner", "admin"]);
    const booking = db.prepare("SELECT * FROM bookings WHERE id = ?").get(decodeURIComponent(bookingRoute[1]));
    if (!booking) throw httpError(404, "Booking not found.");
    const allowed = user.role === "admin"
      || (user.role === "owner" && booking.vendor_id === user.id)
      || (user.role === "user" && booking.user_id === user.id && body.status === "Cancelled");
    if (!allowed) throw httpError(403, "You cannot update this booking.");
    const status = cleanText(body.status, 20);
    const validStatuses = user.role === "admin"
      ? ["Pending", "Confirmed", "Completed", "Cancelled"]
      : user.role === "owner" ? ["Confirmed", "Cancelled"] : ["Cancelled"];
    if (!validStatuses.includes(status)) throw httpError(400, "Invalid booking status.");
    const data = { ...JSON.parse(booking.data_json), status };
    db.prepare("UPDATE bookings SET status = ?, data_json = ? WHERE id = ?").run(status, JSON.stringify(data), booking.id);
    sendJson(res, 200, { booking: data });
    return;
  }

  if (route === "/api/users/me" && method === "PATCH") {
    requireRole(user, ["user", "owner"]);
    const name = cleanText(body.name, 100);
    const phone = cleanText(body.phone, 30);
    if (name.length < 2 || phone.length < 7) throw httpError(400, "Provide a name and valid phone number.");
    db.prepare("UPDATE users SET name = ?, phone = ? WHERE id = ?").run(name, phone, user.id);
    sendJson(res, 200, { user: publicUser(db.prepare("SELECT * FROM users WHERE id = ?").get(user.id)) });
    return;
  }

  const favoriteRoute = route.match(/^\/api\/favorites(?:\/([^/]+))?$/);
  if (favoriteRoute) {
    requireRole(user, ["user"]);
    if (method === "GET") {
      const favorites = db.prepare(`
        SELECT p.data_json FROM favorites f JOIN properties p ON p.id = f.property_id
        WHERE f.user_id = ? AND p.status IN ('Approved', 'Available')
      `).all(user.id).map((row) => JSON.parse(row.data_json));
      sendJson(res, 200, { favorites });
      return;
    }
    const propertyId = decodeURIComponent(favoriteRoute[1] || body.propertyId || "");
    if (!propertyId) throw httpError(400, "A property ID is required.");
    const property = readProperty(db, propertyId);
    if (method === "PUT") {
      if (!property || !["Approved", "Available"].includes(property.status)) throw httpError(404, "Property not found.");
      db.prepare("INSERT OR IGNORE INTO favorites (user_id, property_id) VALUES (?, ?)").run(user.id, propertyId);
      sendJson(res, 200, { ok: true });
      return;
    }
    if (method === "DELETE") {
      db.prepare("DELETE FROM favorites WHERE user_id = ? AND property_id = ?").run(user.id, propertyId);
      sendJson(res, 200, { ok: true });
      return;
    }
  }

  if (route === "/api/admin/summary" && method === "GET") {
    requireRole(user, ["admin"]);
    const count = (sql) => db.prepare(sql).get().count;
    sendJson(res, 200, {
      buyers: count("SELECT COUNT(*) AS count FROM users WHERE role = 'user'"),
      owners: count("SELECT COUNT(*) AS count FROM users WHERE role = 'owner'"),
      properties: count("SELECT COUNT(*) AS count FROM properties"),
      pendingProperties: count("SELECT COUNT(*) AS count FROM properties WHERE status = 'Pending'"),
      inquiries: count("SELECT COUNT(*) AS count FROM inquiries"),
      bookings: count("SELECT COUNT(*) AS count FROM bookings"),
      pendingBookings: count("SELECT COUNT(*) AS count FROM bookings WHERE status = 'Pending'"),
    });
    return;
  }

  sendJson(res, 404, { error: "API endpoint not found." });
}

function makeBootstrap(db, user) {
  const properties = getVisibleProperties(db, user);
  const allUsers = user?.role === "admin"
    ? db.prepare("SELECT * FROM users ORDER BY registered_at DESC").all().map(publicUser)
    : [
      ...(user ? [publicUser(user)] : []),
      ...db.prepare("SELECT id, name, role, status, registered_at AS registeredAt FROM users WHERE role = 'owner' AND status = 'Active'").all()
        .filter((owner) => owner.id !== user?.id),
    ];
  const inquiries = !user ? []
    : user.role === "admin" ? db.prepare("SELECT data_json FROM inquiries ORDER BY submitted_at DESC").all().map((row) => JSON.parse(row.data_json))
      : user.role === "owner" ? db.prepare("SELECT data_json FROM inquiries WHERE vendor_id = ? ORDER BY submitted_at DESC").all(user.id).map((row) => JSON.parse(row.data_json))
        : db.prepare("SELECT data_json FROM inquiries WHERE user_id = ? ORDER BY submitted_at DESC").all(user.id).map((row) => JSON.parse(row.data_json));
  const bookings = !user ? []
    : user.role === "admin" ? db.prepare("SELECT data_json FROM bookings ORDER BY booking_date DESC").all().map((row) => JSON.parse(row.data_json))
      : user.role === "owner" ? db.prepare("SELECT data_json FROM bookings WHERE vendor_id = ? ORDER BY booking_date DESC").all(user.id).map((row) => JSON.parse(row.data_json))
        : db.prepare("SELECT data_json FROM bookings WHERE user_id = ? ORDER BY booking_date DESC").all(user.id).map((row) => JSON.parse(row.data_json));
  const favorites = user?.role === "user"
    ? db.prepare("SELECT p.data_json FROM favorites f JOIN properties p ON p.id = f.property_id WHERE f.user_id = ?").all(user.id).map((row) => JSON.parse(row.data_json))
    : [];
  const counts = {
    buyers: db.prepare("SELECT COUNT(*) AS count FROM users WHERE role = 'user'").get().count,
    owners: db.prepare("SELECT COUNT(*) AS count FROM users WHERE role = 'owner'").get().count,
  };
  return { user: user ? publicUser(user) : null, users: allUsers, properties, inquiries, bookings, favorites, counts };
}

function getVisibleProperties(db, user) {
  if (user?.role === "admin") {
    return db.prepare("SELECT data_json FROM properties ORDER BY created_at DESC").all().map((row) => JSON.parse(row.data_json));
  }
  if (user?.role === "owner") {
    return db.prepare(`
      SELECT data_json FROM properties
      WHERE vendor_id = ? OR status IN ('Approved', 'Available')
      ORDER BY created_at DESC
    `).all(user.id).map((row) => JSON.parse(row.data_json));
  }
  return db.prepare("SELECT data_json FROM properties WHERE status IN ('Approved', 'Available') ORDER BY created_at DESC").all().map((row) => JSON.parse(row.data_json));
}

function normalizeProperty(body, user, existing) {
  const title = cleanText(body.title ?? existing?.title, 150);
  const location = cleanText(body.location || [body.city, body.state].filter(Boolean).join(", ") || existing?.location, 200);
  const price = Number(body.price ?? existing?.price);
  if (title.length < 3 || location.length < 2 || !Number.isFinite(price) || price < 0 || price > 1_000_000_000_000) {
    throw httpError(400, "A title, location, and valid price are required.");
  }
  const id = existing?.id || cleanText(body.id, 100) || crypto.randomUUID();
  const createdAt = existing?.createdAt || new Date().toISOString();
  const amenities = Array.isArray(body.amenities ?? existing?.amenities)
    ? (body.amenities ?? existing.amenities).slice(0, 30).map((value) => cleanText(value, 50)).filter(Boolean)
    : [];
  const image = typeof (body.image ?? existing?.image) === "string" ? (body.image ?? existing.image).slice(0, 2_500_000) : "";
  return {
    ...existing,
    id,
    title,
    location,
    price,
    type: cleanText(body.type ?? existing?.type, 50) || "Property",
    status: "Pending",
    vendorId: user.id,
    createdAt,
    updatedAt: new Date().toISOString(),
    description: cleanText(body.description ?? existing?.description, 5000),
    address: cleanText(body.address ?? existing?.address, 200),
    city: cleanText(body.city ?? existing?.city, 100),
    state: cleanText(body.state ?? existing?.state, 100),
    pincode: cleanText(body.pincode ?? existing?.pincode, 20),
    area: cleanText(body.area ?? existing?.area, 80),
    furnishing: cleanText(body.furnishing ?? existing?.furnishing, 50),
    beds: boundedInteger(body.beds ?? existing?.beds),
    baths: boundedInteger(body.baths ?? existing?.baths),
    amenities,
    image,
    listedAt: cleanText(body.listedAt ?? existing?.listedAt, 20),
  };
}

function saveProperty(db, property) {
  db.prepare(`
    UPDATE properties SET status = ?, data_json = ? WHERE id = ?
  `).run(property.status, JSON.stringify(property), property.id);
}

function readProperty(db, id) {
  const row = db.prepare("SELECT data_json FROM properties WHERE id = ?").get(id);
  return row ? JSON.parse(row.data_json) : null;
}

function canViewProperty(user, property) {
  return property.status === "Approved" || property.status === "Available"
    || user?.role === "admin" || (user?.role === "owner" && user.id === property.vendorId);
}

function currentUser(req, db) {
  const token = readCookie(req, "propertypro_session");
  if (!token) return null;
  const session = db.prepare("SELECT user_id FROM sessions WHERE token_hash = ? AND expires_at > ?").get(digest(token), Date.now());
  if (!session) return null;
  return db.prepare("SELECT * FROM users WHERE id = ? AND status = 'Active'").get(session.user_id) || null;
}

function createSession(db, userId) {
  const token = crypto.randomBytes(32).toString("base64url");
  db.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)")
    .run(digest(token), userId, Date.now() + SESSION_TTL_MS);
  return token;
}

function publicUser(user) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    phone: user.phone,
    role: user.role,
    status: user.status,
    registeredAt: user.registered_at || user.registeredAt,
  };
}

function requireRole(user, roles) {
  if (!user) throw httpError(401, "Sign in to continue.");
  if (!roles.includes(user.role)) throw httpError(403, "Your account cannot perform this action.");
}

function readCookie(req, name) {
  const cookies = String(req.headers.cookie || "").split(";");
  for (const cookie of cookies) {
    const separator = cookie.indexOf("=");
    if (separator > 0 && cookie.slice(0, separator).trim() === name) return decodeURIComponent(cookie.slice(separator + 1).trim());
  }
  return "";
}

function setSessionCookie(res, token, options) {
  const secure = options.secureCookies ?? process.env.NODE_ENV === "production";
  res.setHeader("Set-Cookie", `propertypro_session=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_TTL_MS / 1000}${secure ? "; Secure" : ""}`);
}

function clearSessionCookie(res, options) {
  const secure = options.secureCookies ?? process.env.NODE_ENV === "production";
  res.setHeader("Set-Cookie", `propertypro_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secure ? "; Secure" : ""}`);
}

function isSameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    return new URL(origin).host === req.headers.host;
  } catch {
    return false;
  }
}

async function readJson(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw httpError(413, "Request body is too large.");
    chunks.push(chunk);
  }
  if (size === 0) return {};
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (!value || typeof value !== "object" || Array.isArray(value)) throw httpError(400, "Request body must be a JSON object.");
    return value;
  } catch {
    throw httpError(400, "Request body must be a valid JSON object.");
  }
}

async function serveStatic(req, res, url, webRoot) {
  if (!["GET", "HEAD"].includes(req.method)) {
    sendJson(res, 405, { error: "Method not allowed." });
    return;
  }
  let pathname;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    sendJson(res, 400, { error: "Invalid URL path." });
    return;
  }
  const relativePath = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
  if (relativePath.split(/[\\/]/)[0] === "backend") {
    sendJson(res, 404, { error: "Page not found." });
    return;
  }
  const target = path.resolve(webRoot, relativePath);
  if (target !== webRoot && !target.startsWith(`${webRoot}${path.sep}`)) {
    sendJson(res, 403, { error: "Path is outside the public application." });
    return;
  }
  let stat;
  try {
    stat = fs.statSync(target);
    if (stat.isDirectory()) {
      const directory = relativePath.replace(/\/+$/, "");
      if (["admin", "owner", "user"].includes(directory)) {
        const dashboardPath = `${pathname.replace(/\/+$/, "")}/dashboard.html${url.search}`;
        res.writeHead(302, { Location: dashboardPath });
        res.end();
        return;
      }
      const defaultPage = "index.html";
      pathname = `${pathname.replace(/\/+$/, "")}/${defaultPage}`;
      return serveStatic(req, res, new URL(pathname, url), webRoot);
    }
  } catch {
    sendJson(res, 404, { error: "Page not found." });
    return;
  }
  if (!stat.isFile() || path.basename(target).startsWith(".")) {
    sendJson(res, 404, { error: "Page not found." });
    return;
  }
  const types = {
    ".css": "text/css; charset=utf-8",
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".svg": "image/svg+xml",
    ".webp": "image/webp",
  };
  res.writeHead(200, {
    "Content-Type": types[path.extname(target).toLowerCase()] || "application/octet-stream",
    "Content-Length": stat.size,
    "Cache-Control": [".html", ".js", ".css"].includes(path.extname(target).toLowerCase()) ? "no-cache" : "public, max-age=300",
  });
  if (req.method === "HEAD") res.end();
  else fs.createReadStream(target).pipe(res);
}

function setSecurityHeaders(res) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
}

function sendJson(res, status, value) {
  const body = JSON.stringify(value);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Length": Buffer.byteLength(body),
  });
  res.end(body);
}

function cleanText(value, maxLength) {
  return typeof value === "string" ? value.trim().slice(0, maxLength) : "";
}

function normalizeEmail(value) {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

function isEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) && value.length <= 254;
}

function isDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function boundedInteger(value) {
  const number = Number(value);
  return Number.isInteger(number) && number >= 0 && number <= 50 ? number : 0;
}

function digest(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function httpError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

module.exports = { createApplication, hashPassword, verifyPassword };
