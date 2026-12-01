// Browser cache and static-preview fallback for the PropertyPro API.
(() => {
  const keys = {
    users: "propertyProDemoUsers",
    session: "propertyProDemoSession",
    properties: "propertyProDemoProperties",
    inquiries: "propertyProDemoInquiries",
    bookings: "propertyProDemoBookings",
    flash: "propertyProDemoFlash",
  };
  const roles = {
    user: "user/dashboard.html",
    owner: "owner/dashboard.html",
    admin: "admin/dashboard.html",
  };
  const demoPassword = "demo123"; // Demo-only; submitted passwords are never persisted.

  // JSON supports static preview; the API bootstrap replaces these records when the server is available.
  const path = window.location.pathname;
  const section = path.match(/\/(admin|owner|user)\//);
  const base = section ? path.slice(0, section.index) : path.slice(0, path.lastIndexOf("/"));
  let apiAvailable = false;
  const apiRequest = async (route, options = {}) => {
    const response = await fetch(`${base}/api${route}`, {
      credentials: "same-origin",
      ...options,
      headers: {
        ...(options.body ? { "Content-Type": "application/json" } : {}),
        ...options.headers,
      },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error || `Request failed (${response.status}).`);
    return payload;
  };
  window.PropertyProApi = {
    request: apiRequest,
    get available() { return apiAvailable; },
  };

  const ready = Promise.all([
    ["users", keys.users], ["properties", keys.properties], ["inquiries", keys.inquiries], ["bookings", keys.bookings], ["vendors", "propertyProDemoVendors"],
  ].map(async ([name, storageKey]) => {
    try {
      const response = await fetch(`${base}/data/${name}.json`);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const payload = await response.json();
      if (!payload || !Array.isArray(payload[name])) throw new Error(`Invalid ${name}.json structure`);
      if (localStorage.getItem(storageKey) === null) localStorage.setItem(storageKey, JSON.stringify(payload[name]));
    } catch (error) {
      console.warn(`PropertyPro could not load data/${name}.json; existing browser data remains available.`, error);
    }
  })).then(async () => {
    try {
      const bootstrap = await apiRequest("/bootstrap");
      apiAvailable = true;
      window.PropertyProCounts = bootstrap.counts || null;
      if (Array.isArray(bootstrap.users)) localStorage.setItem(keys.users, JSON.stringify(bootstrap.users));
      if (Array.isArray(bootstrap.properties)) localStorage.setItem(keys.properties, JSON.stringify(bootstrap.properties));
      if (Array.isArray(bootstrap.inquiries)) localStorage.setItem(keys.inquiries, JSON.stringify(bootstrap.inquiries));
      if (Array.isArray(bootstrap.bookings)) localStorage.setItem(keys.bookings, JSON.stringify(bootstrap.bookings));
      const serverUser = bootstrap.user;
      if (serverUser) {
        localStorage.setItem(keys.session, JSON.stringify({ ...serverUser, serverAuthenticated: true }));
      } else {
        localStorage.removeItem(keys.session);
      }
      if (serverUser?.role === "user" && Array.isArray(bootstrap.favorites)) {
        localStorage.setItem(`propertyProDemoFavorites:${serverUser.email.toLowerCase()}`, JSON.stringify(bootstrap.favorites));
      }
    } catch (error) {
      if (error instanceof TypeError) {
        console.info("PropertyPro API is not connected; using browser demo storage.");
      } else {
        console.warn("PropertyPro API is unavailable; using browser demo storage.", error);
      }
    }
  });
  ready.then(() => {
    try {
      const storedProperties = localStorage.getItem(keys.properties);
      const currentProperties = storedProperties === null ? null : JSON.parse(storedProperties);
      if (Array.isArray(currentProperties)) {
        const cleanProperties = currentProperties.filter((property) => !property.isSample).map(({ ownerEmail, ...property }) => property);
        localStorage.setItem(keys.properties, JSON.stringify(cleanProperties));
        currentProperties.splice(0, currentProperties.length, ...cleanProperties);
      }
      const storedUsers = localStorage.getItem(keys.users);
      const currentUsers = storedUsers === null ? null : JSON.parse(storedUsers);
      if (Array.isArray(currentUsers) && !apiAvailable) {
        const cleanUsers = currentUsers.filter((user) => user.role !== "admin");
        localStorage.setItem(keys.users, JSON.stringify(cleanUsers));
        currentUsers.splice(0, currentUsers.length, ...cleanUsers);
      }
      const session = JSON.parse(localStorage.getItem(keys.session) || "null");
      if (session?.role === "admin" && session.serverAuthenticated !== true && !apiAvailable) localStorage.removeItem(keys.session);
      if (Array.isArray(currentUsers) && !apiAvailable) {
        const userIds = new Set(currentUsers.filter((user) => user.role === "user").map((user) => user.id));
        const storedInquiries = localStorage.getItem(keys.inquiries);
        if (storedInquiries !== null) {
          const inquiries = JSON.parse(storedInquiries);
          if (Array.isArray(inquiries)) localStorage.setItem(keys.inquiries, JSON.stringify(inquiries.filter((item) => userIds.has(item.userId))));
        }
      }
      if (Array.isArray(currentProperties)) {
        const propertyIds = new Set(currentProperties.map((property) => String(property.id)));
        for (let index = 0; index < localStorage.length; index += 1) {
          const key = localStorage.key(index);
          if (!key?.startsWith("propertyProDemoFavorites:")) continue;
          const favorites = JSON.parse(localStorage.getItem(key) || "[]");
          if (Array.isArray(favorites)) localStorage.setItem(key, JSON.stringify(favorites.filter((item) => propertyIds.has(String(item.id)))));
        }
      }
    } catch { /* Keep the page usable when browser storage is unavailable. */ }
  });

  function read(key, fallback) {
    try {
      const value = JSON.parse(localStorage.getItem(key));
      return value === null ? fallback : value;
    } catch {
      return fallback;
    }
  }

  function write(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      window.dispatchEvent(new CustomEvent("propertypro:data-updated", { detail: { key } }));
      return true;
    } catch {
      return false;
    }
  }

  function makeId(prefix) {
    return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  }

  function getUsers() {
    const users = read(keys.users, []);
    return Array.isArray(users) ? users : [];
  }

  function updateProfile(changes) {
    const session = getSession();
    if (!session || session.role === "admin") return false;
    const users = getUsers();
    const index = users.findIndex((user) => user.id === session.id);
    if (index < 0) return false;
    users[index] = { ...users[index], name: changes.name.trim(), phone: changes.phone };
    const updatedSession = { ...session, name: users[index].name };
    return write(keys.users, users) && write(keys.session, updatedSession);
  }

  function getSession() {
    const session = read(keys.session, null);
    if (session?.role === "admin" && session.serverAuthenticated !== true) {
      try { localStorage.removeItem(keys.session); } catch { /* No Admin identity is stored in this frontend demo. */ }
      return null;
    }
    return session && roles[session.role] ? session : null;
  }

  function setSession(user, message, serverAuthenticated = false) {
    const session = { id: user.id, name: user.name, email: user.email, role: user.role, serverAuthenticated };
    if (!write(keys.session, session)) return false;
    const guestFavorites = read("propertyProDemoFavorites:guest", []);
    const accountFavoriteKey = `propertyProDemoFavorites:${user.email.toLowerCase()}`;
    if (Array.isArray(guestFavorites) && guestFavorites.length) {
      const savedFavorites = read(accountFavoriteKey, []);
      const merged = [...(Array.isArray(savedFavorites) ? savedFavorites : [])];
      guestFavorites.forEach((favorite) => {
        if (!merged.some((item) => item.id === favorite.id)) merged.push(favorite);
      });
      write(accountFavoriteKey, merged);
      try { localStorage.removeItem("propertyProDemoFavorites:guest"); } catch { /* Favorites remain optional */ }
    }
    if (message) write(keys.flash, message);
    return true;
  }

  function registerUser(details) {
    const users = getUsers();
    const email = details.email.trim().toLowerCase();
    if (users.some((user) => user.email.toLowerCase() === email)) {
      return { ok: false, message: "An account with that email already exists in this browser." };
    }
    const user = {
      id: makeId("user"),
      name: details.name.trim(),
      email,
      phone: details.phone,
      role: details.role === "owner" ? "owner" : "user",
      status: "Active",
      registeredAt: new Date().toISOString(),
    };
    if (!write(keys.users, [...users, user])) {
      return { ok: false, message: "The browser could not save this demo account. Check localStorage availability." };
    }
    if (!setSession(user, `Registration successful! Welcome, ${user.name}.`)) {
      return { ok: false, message: "The browser could not save the demo login state." };
    }
    return { ok: true, user };
  }

  function login(emailValue, password, selectedRole) {
    const email = emailValue.trim().toLowerCase();
    const user = getUsers().find((item) => item.email.toLowerCase() === email);

    if (!user || password !== demoPassword || user.role !== selectedRole) {
      return { ok: false, message: `Login failed. Check the email and role. Use the shared demo password: ${demoPassword}.` };
    }
    if (!setSession(user, `Login Successful! Welcome back, ${user.name}.`)) {
      return { ok: false, message: "The browser could not save the demo login state." };
    }
    return { ok: true, user, destination: roles[user.role] };
  }

  function getProperties() {
    const properties = read(keys.properties, []);
    return Array.isArray(properties) ? properties : [];
  }

  function saveProperty(property) {
    const properties = getProperties();
    const index = properties.findIndex((item) => item.id === property.id);
    const saved = { ...property, updatedAt: new Date().toISOString() };
    if (index === -1) properties.push(saved);
    else properties[index] = saved;
    if (!write(keys.properties, properties)) return null;
    syncFavoriteSnapshots(saved);
    return saved;
  }

  function syncFavoriteSnapshots(property) {
    try {
      const favoriteKeys = [];
      for (let index = 0; index < localStorage.length; index += 1) {
        const key = localStorage.key(index);
        if (key && key.startsWith("propertyProDemoFavorites:")) favoriteKeys.push(key);
      }
      favoriteKeys.forEach((key) => {
        const favorites = read(key, []);
        if (Array.isArray(favorites) && favorites.some((item) => item.id === property.id)) {
          write(key, favorites.map((item) => item.id === property.id ? { ...item, ...property } : item));
        }
      });
    } catch {
      // Saved favorites remain usable if storage enumeration is unavailable.
    }
  }

  function deleteProperty(id) {
    const properties = getProperties();
    const property = properties.find((item) => item.id === id);
    if (property?.isSample) {
      return write(keys.properties, properties.map((item) => item.id === id ? { ...item, deleted: true } : item));
    }
    return write(keys.properties, properties.filter((item) => item.id !== id));
  }

  function getInquiries() {
    const inquiries = read(keys.inquiries, []);
    return Array.isArray(inquiries) ? inquiries : [];
  }

  function getBookings() {
    const bookings = read(keys.bookings, []);
    return Array.isArray(bookings) ? bookings : [];
  }

  function updateBooking(id, status) {
    const bookings = getBookings();
    const index = bookings.findIndex((booking) => booking.id === id);
    if (index < 0) return false;
    bookings[index] = { ...bookings[index], status };
    return write(keys.bookings, bookings);
  }

  function saveInquiry(inquiry) {
    const session = getSession();
    if (!session || session.role !== "user") return null;
    const inquiries = getInquiries();
    const saved = {
      ...inquiry,
      userId: session.id,
      userEmail: session.email,
      name: session.name,
      id: makeId("inquiry"),
      submittedAt: new Date().toISOString(),
      status: "New",
    };
    return write(keys.inquiries, [...inquiries, saved]) ? saved : null;
  }

  function updateInquiry(id, changes) {
    const inquiries = getInquiries();
    const index = inquiries.findIndex((item) => item.id === id);
    if (index === -1) return false;
    inquiries[index] = { ...inquiries[index], ...changes };
    return write(keys.inquiries, inquiries);
  }

  function favoriteKey() {
    const session = getSession();
    return `propertyProDemoFavorites:${session ? session.email.toLowerCase() : "guest"}`;
  }

  function getFavorites() {
    const favorites = read(favoriteKey(), []);
    return Array.isArray(favorites) ? favorites : [];
  }

  function setFavorites(favorites) {
    return write(favoriteKey(), favorites);
  }

  function toggleFavorite(property) {
    const favorites = getFavorites();
    const exists = favorites.some((item) => item.id === property.id);
    const updated = exists ? favorites.filter((item) => item.id !== property.id) : [...favorites, property];
    return setFavorites(updated) ? !exists : null;
  }

  function removeFavoritesForProperty(id) {
    try {
      const keysToUpdate = [];
      for (let index = 0; index < localStorage.length; index += 1) {
        const key = localStorage.key(index);
        if (key && key.startsWith("propertyProDemoFavorites:")) keysToUpdate.push(key);
      }
      keysToUpdate.forEach((key) => {
        const favorites = read(key, []);
        write(key, Array.isArray(favorites) ? favorites.filter((item) => item.id !== id) : []);
      });
    } catch {
      // Keep the rest of the property action available if storage is restricted.
    }
  }

  function slug(value) {
    return value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "property";
  }

  function cardToProperty(card) {
    const title = card.querySelector(".property-title")?.textContent.trim() || "Property";
    const priceText = card.dataset.price || card.querySelector(".price")?.textContent || "0";
    const image = card.querySelector("img")?.src || "";
    const location = card.dataset.location || card.querySelector(".location-line")?.textContent.replace("📍", "").trim() || "";
    const locationParts = location.split(",").map((part) => part.trim());
    return {
      id: card.dataset.propertyId || `sample-${slug(title)}`,
      title,
      type: card.dataset.type || card.querySelector(".type-badge")?.textContent.trim() || "Property",
      location,
      city: locationParts[0] || "",
      state: locationParts.slice(1).join(", "),
      price: Number(String(priceText).replace(/[^0-9.]/g, "")) || 0,
      beds: Number(card.dataset.beds) || 0,
      description: card.querySelector(".property-body > p")?.textContent.trim() || "",
      image,
      status: "Available",
      listedAt: new Date().toISOString().slice(0, 10),
      isSample: true,
    };
  }

  function makeElement(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  }

  function statusClass(status) {
    const value = String(status || "").toLowerCase();
    if (value.includes("pending") || value === "new") return "status-pending";
    if (value.includes("reject")) return "status-rejected";
    if (value.includes("sold")) return "status-sold";
    if (value.includes("rent")) return "status-rented";
    if (value.includes("confirm")) return "status-confirmed";
    return "status-active";
  }

  function makeListingCard(property) {
    const card = makeElement("article", "card property-card large");
    card.dataset.propertyId = property.id;
    card.dataset.type = property.type || "Property";
    card.dataset.location = property.location || "";
    card.dataset.price = String(property.price || 0);
    card.dataset.beds = String(property.beds || 0);
    card.dataset.listed = property.listedAt || "";

    const imageWrap = makeElement("div", "image-wrap");
    const image = makeElement("img");
    image.src = property.image || "https://images.unsplash.com/photo-1494526585095-c41746248156?auto=format&fit=crop&w=1000&q=80";
    image.alt = property.title;
    imageWrap.append(image);

    const body = makeElement("div", "property-body");
    const meta = makeElement("div", "meta-row");
    meta.append(makeElement("span", "badge type-badge", property.type || "Property"));
    meta.append(makeElement("span", "price", `$${Number(property.price || 0).toLocaleString()}`));
    const title = makeElement("h3", "property-title", property.title);
    const location = makeElement("div", "location-line", `📍 ${property.location || "Location not provided"}`);
    const description = makeElement("p", "", property.description || "New demo listing");
    description.style.marginTop = "14px";
    const specs = makeElement("div", "spec-grid");
    if (property.beds) specs.append(makeElement("span", "", `🛏 ${property.beds} Beds`));
    if (property.baths) specs.append(makeElement("span", "", `🛁 ${property.baths} Baths`));
    const actions = makeElement("div", "property-cta");
    const details = makeElement("a", "btn btn-primary btn-small", "View Details");
    details.href = `property-details.html?id=${encodeURIComponent(property.id)}`;
    const inquiry = makeElement("a", "btn btn-secondary btn-small", "Inquiry");
    inquiry.href = `inquiry.html?property=${encodeURIComponent(property.title)}&id=${encodeURIComponent(property.id)}`;
    actions.append(details, inquiry);
    body.append(meta, title, location, specs, description, actions);
    card.append(imageWrap, body);
    return card;
  }

  function injectStoredListings(container) {
    if (!container) return;
    const properties = getProperties().filter((property) => !property.deleted && ["Approved", "Available"].includes(property.status));
    if (!properties.length) {
      const empty = makeElement("p", "meta", "No approved properties are available right now.");
      container.replaceChildren(empty);
      return;
    }
    container.replaceChildren(...properties.map(makeListingCard));
  }

  function seedSampleProperty(property) {
    const existing = getProperties().find((item) => item.id === property.id);
    if (existing) return existing;
    return saveProperty({ ...property, isSample: true });
  }

  window.PropertyProDemo = {
    demoPassword,
    makeId,
    getSession,
    getUsers,
    updateProfile,
    getProperties,
    getInquiries,
    getBookings,
    updateBooking,
    ready,
    getFavorites,
    registerUser,
    login,
    setSession,
    saveProperty,
    deleteProperty,
    saveInquiry,
    updateInquiry,
    toggleFavorite,
    cardToProperty,
    makeListingCard,
    injectStoredListings,
    seedSampleProperty,
    removeFavoritesForProperty,
    setFlash(message) { return write(keys.flash, message); },
    takeFlash() {
      const message = read(keys.flash, "");
      try { localStorage.removeItem(keys.flash); } catch { /* localStorage may be unavailable */ }
      return typeof message === "string" ? message : "";
    },
  };
})();

// Shared page interactions. Every block checks for the elements it needs.
document.addEventListener("DOMContentLoaded", async () => {
  const demo = window.PropertyProDemo;
  await demo.ready;
  demo.injectStoredListings(document.querySelector("#property-results"));
  demo.injectStoredListings(document.querySelector("#homepage-featured"));
  demo.injectStoredListings(document.querySelector(".related-grid"));
  const publicListings = demo.getProperties().filter((property) => !property.deleted && ["Approved", "Available"].includes(property.status));
  const propertyCount = document.querySelector("#home-property-count");
  const vendorCount = document.querySelector("#home-vendor-count");
  if (propertyCount) propertyCount.textContent = String(publicListings.length);
  if (vendorCount) vendorCount.textContent = String(window.PropertyProCounts?.owners ?? demo.getUsers().filter((user) => user.role === "owner").length);
  const overview = {
    "home-total-properties": demo.getProperties().filter((item) => !item.deleted).length,
    "home-total-users": window.PropertyProCounts?.buyers ?? demo.getUsers().filter((user) => user.role === "user").length,
    "home-total-managers": window.PropertyProCounts?.owners ?? demo.getUsers().filter((user) => user.role === "owner").length,
    "home-total-bookings": demo.getBookings().length,
  };
  Object.entries(overview).forEach(([id, value]) => {
    const element = document.getElementById(id);
    if (element) element.textContent = String(value);
  });
  function makeElement(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  }
  function statusClass(status) {
    const value = String(status || "").toLowerCase();
    if (value.includes("pending") || value === "new") return "status-pending";
    if (value.includes("reject")) return "status-rejected";
    if (value.includes("sold")) return "status-sold";
    if (value.includes("rent")) return "status-rented";
    if (value.includes("confirm")) return "status-confirmed";
    return "status-active";
  }
  const roles = { user: "user/dashboard.html", owner: "owner/dashboard.html", admin: "admin/dashboard.html" };
  const sectionMatch = window.location.pathname.match(/\/(admin|owner|user)\//);
  const requiredRole = sectionMatch ? sectionMatch[1] : "";
  const projectBase = sectionMatch
    ? window.location.pathname.slice(0, sectionMatch.index)
    : window.location.pathname.slice(0, window.location.pathname.lastIndexOf("/"));
  const dashboardShell = document.querySelector(".dashboard-shell");
  if (dashboardShell && requiredRole) {
    const workspace = requiredRole === "user" ? "buyer" : requiredRole;
    dashboardShell.dataset.workspace = workspace;
    const badge = makeElement("span", "workspace-badge", `${workspace[0].toUpperCase()}${workspace.slice(1)} workspace`);
    (document.querySelector(".topbar-actions") || document.querySelector(".topbar"))?.append(badge);
  }
  const session = demo.getSession();
  const role = session?.role || "";

  function showNotice(message, kind = "demo-notice") {
    if (!message) return;
    const host = document.querySelector(".auth-header") || document.querySelector(".dashboard-main .topbar") || document.querySelector(".page-banner-inner") || document.querySelector(".nav-actions") || document.body;
    if (!host) return;
    const notice = document.createElement("p");
    notice.className = `notice ${kind}`;
    notice.setAttribute("role", "status");
    notice.textContent = message;
    host.append(notice);
  }

  function redirectForRole() {
    const activeSession = demo.getSession();
    if (!activeSession) {
      demo.setFlash("Please log in to open that dashboard.");
      window.location.replace(`${projectBase}/login.html`);
      return false;
    }
    if (activeSession.role !== requiredRole) {
      demo.setFlash(`Access denied for this demo role. Opening your ${activeSession.role} dashboard instead.`);
      window.location.replace(`${projectBase}/${roles[activeSession.role]}`);
      return false;
    }
    return true;
  }

  if (requiredRole && !redirectForRole()) return;
  window.addEventListener("pageshow", (event) => {
    if (event.persisted && requiredRole) redirectForRole();
  });

  const flash = demo.takeFlash();
  showNotice(flash);

  document.querySelectorAll("[data-role-link]").forEach((link) => {
    link.hidden = link.dataset.roleLink !== role;
  });
  document.querySelectorAll("[data-public-auth]").forEach((link) => { link.hidden = Boolean(session); });
  document.querySelectorAll("[data-demo-logout]").forEach((link) => {
    link.hidden = !session;
    link.addEventListener("click", async (event) => {
      event.preventDefault();
      if (window.PropertyProApi?.available) {
        try {
          await window.PropertyProApi.request("/auth/logout", { method: "POST", body: {} });
        } catch (error) {
          showNotice(error.message, "demo-notice");
          return;
        }
      }
      try { localStorage.removeItem("propertyProDemoSession"); } catch { /* Continue to home */ }
      window.location.href = `${projectBase}/index.html`;
    });
  });

  // Show the account name in public navigation and update the existing dashboard avatar.
  document.querySelectorAll("[data-current-user]").forEach((name) => {
    name.textContent = session?.name || "";
    name.hidden = !session;
  });
  document.querySelectorAll(".avatar-badge").forEach((avatar) => {
    if (session) {
      avatar.textContent = session.name.split(/\s+/).map((part) => part[0]).join("").slice(0, 2).toUpperCase();
      avatar.setAttribute("aria-label", session.name);
    }
  });
  const userHeading = document.querySelector("[data-user-welcome]");
  if (userHeading && session) userHeading.textContent = `Welcome back, ${session.name}`;

  // Enforce the phone input rules already declared on the HTML fields.
  document.querySelectorAll('input[type="tel"]').forEach((input) => {
    const keepDigits = () => {
      const cursor = input.selectionStart ?? input.value.length;
      const digitsBeforeCursor = input.value.slice(0, cursor).replace(/\D/g, "").length;
      const digits = input.value.replace(/\D/g, "").slice(0, 10);
      input.value = digits;
      const position = Math.min(digitsBeforeCursor, digits.length);
      input.setSelectionRange(position, position);
    };
    keepDigits();
    input.addEventListener("input", keepDigits);
    input.addEventListener("paste", (event) => {
      event.preventDefault();
      const pastedDigits = (event.clipboardData?.getData("text") ?? "").replace(/\D/g, "");
      const start = input.selectionStart ?? input.value.length;
      const end = input.selectionEnd ?? start;
      const before = input.value.slice(0, start);
      const after = input.value.slice(end);
      input.value = (before + pastedDigits + after).replace(/\D/g, "").slice(0, 10);
      const position = Math.min(before.replace(/\D/g, "").length + pastedDigits.length, input.value.length);
      input.setSelectionRange(position, position);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  });

  document.querySelectorAll("[data-toggle-password]").forEach((button) => {
    button.addEventListener("click", () => {
      const input = document.getElementById(button.dataset.togglePassword);
      if (!input) return;
      const showing = input.type === "password";
      input.type = showing ? "text" : "password";
      button.textContent = showing ? "Hide" : "Show";
      button.setAttribute("aria-pressed", String(showing));
    });
  });

  // Login feedback and demo account role selection.
  const emailInput = document.querySelector("#email");
  const roleSelect = document.querySelector("#login-role");
  if (emailInput && roleSelect) {
    emailInput.addEventListener("input", () => {
      const account = demo.getUsers().find((item) => typeof item.email === "string" && item.email.toLowerCase() === emailInput.value.trim().toLowerCase());
      if (account) roleSelect.value = `${account.role}/dashboard.html`;
    });
  }

  // Add/remove save buttons to the existing listing cards and property details panel.
  function updateFavoriteButton(button, property) {
    const isSaved = demo.getFavorites().some((favorite) => favorite.id === property.id);
    button.textContent = isSaved ? "Remove Saved Property" : "Save Property";
  }

  function connectFavoriteButton(button, property) {
    updateFavoriteButton(button, property);
    button.addEventListener("click", async () => {
      const currentlySaved = demo.getFavorites().some((favorite) => favorite.id === property.id);
      if (window.PropertyProApi?.available && session?.role === "user") {
        button.disabled = true;
        try {
          await window.PropertyProApi.request(`/favorites/${encodeURIComponent(property.id)}`, { method: currentlySaved ? "DELETE" : "PUT" });
        } catch (error) {
          showNotice(error.message, "demo-notice");
          return;
        } finally {
          button.disabled = false;
        }
      }
      const saved = demo.toggleFavorite(property);
      if (saved === null) {
        showNotice("Could not save this property in browser storage.", "demo-notice");
        return;
      }
      button.textContent = saved ? "Remove Saved Property" : "Save Property";
      showNotice(saved ? "Property saved successfully!" : "Property removed from saved properties.", "demo-notice");
      renderSavedProperties();
    });
  }

  document.querySelectorAll(".property-card").forEach((card) => {
    const actions = card.querySelector(".property-cta");
    if (!actions || actions.querySelector("[data-favorite-button]")) return;
    const property = demo.cardToProperty(card);
    if (property.id.startsWith("sample-") && !demo.getProperties().some((saved) => saved.id === property.id)) {
      demo.seedSampleProperty(property);
    }
    actions.querySelectorAll('a[href*="property-details.html"]').forEach((link) => { link.href = `property-details.html?id=${encodeURIComponent(property.id)}`; });
    actions.querySelectorAll('a[href*="inquiry.html"]').forEach((link) => { link.href = `inquiry.html?property=${encodeURIComponent(property.title)}&id=${encodeURIComponent(property.id)}`; });
    const button = makeElement("button", "btn btn-outline btn-small", "Save Property");
    button.type = "button";
    button.dataset.favoriteButton = "true";
    connectFavoriteButton(button, property);
    actions.append(button);
  });

  function detailProperty() {
    const customId = new URLSearchParams(window.location.search).get("id");
    const properties = demo.getProperties().filter((item) => !item.deleted && ["Approved", "Available"].includes(item.status));
    const property = customId ? properties.find((item) => String(item.id) === customId) : properties[0];
    const unavailable = !property || property.deleted || !["Approved", "Available"].includes(property.status);
    if (unavailable) {
      const title = document.querySelector(".detail-panel h2");
      const bannerTitle = document.querySelector(".page-banner h1");
      const location = document.querySelector(".detail-panel .location-line");
      const price = document.querySelector(".detail-panel .price");
      if (title) title.textContent = "Property unavailable";
      if (bannerTitle) bannerTitle.textContent = "Property unavailable";
      if (location) location.textContent = "This demo listing is no longer available.";
      if (price) price.textContent = "";
      document.querySelectorAll(".detail-panel .btn-group a").forEach((link) => { link.hidden = true; });
      return null;
    }
    if (property && !property.deleted) {
      const title = document.querySelector(".detail-panel h2");
      const location = document.querySelector(".detail-panel .location-line");
      const price = document.querySelector(".detail-panel .price");
      const image = document.querySelector("#gallery-image");
      const bannerTitle = document.querySelector(".page-banner h1");
      const type = document.querySelector(".detail-header .type-badge");
      const chips = document.querySelectorAll(".property-meta-bar .meta-chip");
      if (title) title.textContent = property.title;
      if (bannerTitle) bannerTitle.textContent = property.title;
      if (location) location.textContent = `📍 ${property.location}`;
      if (price) price.textContent = `$${Number(property.price || 0).toLocaleString()}`;
      if (image && property.image) { image.src = property.image; image.alt = property.title; }
      const galleryThumbs = document.querySelectorAll(".gallery-thumb");
      galleryThumbs.forEach((thumb, index) => {
        thumb.hidden = index > 0;
        if (index === 0 && property.image) {
          thumb.dataset.image = property.image;
          const thumbImage = thumb.querySelector("img");
          if (thumbImage) { thumbImage.src = property.image; thumbImage.alt = property.title; }
        }
      });
      const galleryCounter = document.querySelector("#gallery-counter");
      if (galleryCounter) galleryCounter.textContent = "1 / 1";
      if (type) type.textContent = property.type || "Property";
      if (chips[0]) chips[0].textContent = `🏡 ${property.type || "Property"}`;
      if (chips[1]) chips[1].textContent = `🛏 ${property.beds || 0} Bedrooms`;
      if (chips[2]) chips[2].textContent = `🛁 ${property.baths || 0} Bathrooms`;
      if (chips[3]) chips[3].textContent = property.area ? `📐 ${property.area}` : "Area details on request";
      const details = document.querySelectorAll(".detail-list span");
      if (details[0]) details[0].textContent = `Furnishing: ${property.furnishing || "Not specified"}`;
      if (details[1]) details[1].textContent = `Status: ${property.status}`;
      const amenityNames = Array.isArray(property.amenities) ? property.amenities : [];
      [".feature-list", ".amenity-list"].forEach((selector) => {
        const list = document.querySelector(selector);
        if (list) list.replaceChildren(...(amenityNames.length ? amenityNames : ["No additional features provided."]).map((name) => makeElement("li", "", name)));
      });
      const nearby = document.querySelector(".detail-panel .info-section p:nth-of-type(2)");
      if (nearby) nearby.textContent = "Contact the property manager for nearby location details.";
      const description = document.querySelector(".detail-panel.info-section p");
      if (description) description.textContent = property.description || "Contact the property manager for more details.";
      const address = document.querySelector(".detail-panel .info-section p strong")?.parentElement;
      if (address) {
        const label = address.querySelector("strong");
        address.replaceChildren(label || document.createElement("strong"), document.createTextNode(` ${property.address || property.location || "Contact the property manager"}`));
        if (label) label.textContent = "Address:";
      }
      document.querySelectorAll('.detail-panel .btn-group a[href="inquiry.html"]').forEach((link) => {
        link.href = `inquiry.html?property=${encodeURIComponent(property.title)}&id=${encodeURIComponent(property.id)}`;
      });
      document.querySelectorAll(".related-grid .property-card").forEach((card) => {
        if (card.dataset.propertyId === String(property.id)) card.remove();
      });
      return property;
    }
    return null;
  }

  const detailActions = document.querySelector(".detail-panel .btn-group");
  if (detailActions) {
    const button = makeElement("button", "btn btn-outline", "Save Property");
    button.type = "button";
    button.dataset.favoriteButton = "true";
    const property = detailProperty();
    if (property) connectFavoriteButton(button, property);
    else { button.textContent = "Property unavailable"; button.disabled = true; }
    detailActions.append(button);
  }

  function renderSavedProperties() {
    const section = document.querySelector("#saved-properties");
    const grid = section?.querySelector(".list-card-grid");
    if (!section || !grid) return;
    grid.replaceChildren();
    const favorites = demo.getFavorites();
    let empty = section.querySelector("[data-saved-empty]");
    if (!empty) {
      empty = makeElement("p", "meta", "No saved properties yet. Use Save Property while browsing.");
      empty.dataset.savedEmpty = "true";
      section.insertBefore(empty, grid);
    }
    empty.hidden = favorites.length > 0;
    favorites.forEach((property) => {
      const card = makeElement("article", "list-card");
      const image = makeElement("img");
      image.src = property.image || "https://images.unsplash.com/photo-1494526585095-c41746248156?auto=format&fit=crop&w=700&q=80";
      image.alt = property.title;
      const content = makeElement("div");
      const heading = makeElement("h4", "", property.title);
      const location = makeElement("p", "meta", property.location);
      const price = makeElement("p", "", `$${Number(property.price || 0).toLocaleString()}`);
      const actions = makeElement("div", "form-actions");
      const details = makeElement("a", "btn btn-secondary btn-small", "View details");
      details.href = `../property-details.html?id=${encodeURIComponent(property.id)}`;
      const remove = makeElement("button", "btn btn-outline btn-small", "Remove Saved Property");
      remove.type = "button";
      remove.addEventListener("click", async () => {
        if (window.PropertyProApi?.available && session?.role === "user") {
          remove.disabled = true;
          try {
            await window.PropertyProApi.request(`/favorites/${encodeURIComponent(property.id)}`, { method: "DELETE" });
          } catch (error) {
            showNotice(error.message, "demo-notice");
            return;
          } finally {
            remove.disabled = false;
          }
        }
        demo.toggleFavorite(property);
        renderSavedProperties();
      });
      actions.append(details, remove);
      content.append(heading, location, price, actions);
      card.append(image, content);
      grid.append(card);
    });
  }
  renderSavedProperties();

  // Owner property rows are built from records created by the add form.
  const ownerTable = document.querySelector(".dashboard-main table.table");
  const ownerTableBody = ownerTable?.querySelector("tbody");
  if (window.location.pathname.endsWith("/owner/my-properties.html") && ownerTableBody) {
    ownerTableBody.replaceChildren();
    demo.getProperties().filter((property) => !property.deleted && property.vendorId === session?.id).forEach((property) => {
      const row = makeElement("tr"); row.dataset.propertyId = property.id;
      const detail = makeElement("td"); const title = makeElement("strong", "", property.title); detail.append(title);
      const location = makeElement("td", "", property.location || "");
      const price = makeElement("td", "", `$${Number(property.price || 0).toLocaleString()}`);
      const type = makeElement("td", "", property.type || "Property");
      const status = makeElement("td"); status.append(makeElement("span", `status-badge ${statusClass(property.status)}`, property.status || "Pending"));
      const views = makeElement("td", "", "0");
      const inquiryCount = makeElement("td", "", String(demo.getInquiries().filter((inquiry) => inquiry.propertyId === property.id).length));
      const created = makeElement("td", "", new Date(property.createdAt || Date.now()).toLocaleDateString());
      const actions = makeElement("td"); const edit = makeElement("a", "action-btn primary", "Edit");
      edit.href = `edit-property.html?id=${encodeURIComponent(property.id)}`;
      const remove = makeElement("a", "action-btn", "Delete"); remove.href = "#"; remove.dataset.deleteProperty = property.id;
      actions.append(edit, remove); row.append(detail, location, price, type, status, views, inquiryCount, created, actions); ownerTableBody.append(row);
    });
  }

  // Create or update a property from the existing owner form fields.
  const propertyForm = document.querySelector(".dashboard-main .form-card-large");
  if (propertyForm) {
    const imagePicker = document.querySelector("#property-image");
    imagePicker?.addEventListener("change", () => {
      const file = imagePicker.files?.[0];
      const preview = document.querySelector("#property-image-preview");
      if (!file || !preview) return;
      if (!file.type.startsWith("image/") || file.size > 1500000) {
        imagePicker.value = "";
        showNotice("Choose an image file smaller than 1.5 MB.", "demo-notice");
        return;
      }
      const reader = new FileReader();
      reader.onload = () => { preview.src = String(reader.result); preview.hidden = false; };
      reader.readAsDataURL(file);
    });
    const isEditPage = window.location.pathname.endsWith("/owner/edit-property.html");
    const editId = new URLSearchParams(window.location.search).get("id");
    if (isEditPage && !editId) {
      demo.setFlash("Choose one of your properties before editing it.");
      window.location.replace("my-properties.html");
      return;
    }
    if (isEditPage && editId) {
      const target = demo.getProperties().find((property) => property.id === editId && !property.deleted);
      if (!target || target.vendorId !== session?.id) {
        demo.setFlash("Access denied. Owners can edit only their own listings.");
        window.location.replace("my-properties.html");
        return;
      }
    }
    if (isEditPage && editId) {
      const existing = demo.getProperties().find((property) => property.id === editId && !property.deleted);
      if (existing) {
        const fields = { "edit-title": existing.title, "edit-type": existing.type, "edit-status": existing.status, "edit-price": `$${Number(existing.price || 0).toLocaleString()}`, "edit-desc": existing.description, "edit-address": existing.address, "edit-city": existing.city, "edit-state": existing.state, "edit-pincode": existing.pincode, "edit-area": existing.area, "edit-bedrooms": existing.beds, "edit-bathrooms": existing.baths };
        Object.entries(fields).forEach(([id, value]) => { const field = document.getElementById(id); if (field && value !== undefined) field.value = value; });
        const selectedAmenities = new Set(existing.amenities || []);
        document.querySelectorAll(".checkbox-grid label").forEach((label) => {
          const input = label.querySelector("input");
          if (input) input.checked = selectedAmenities.has(label.textContent.trim());
        });
      }
    }
    const collect = (draft = false) => {
      const field = (id) => document.getElementById(id)?.value.trim() || "";
      const type = field(isEditPage ? "edit-type" : "type");
      const city = field(isEditPage ? "edit-city" : "city");
      const state = field(isEditPage ? "edit-state" : "state");
      const price = Number(field(isEditPage ? "edit-price" : "price").replace(/[^0-9.]/g, "")) || 0;
      return {
        id: (isEditPage && editId) || demo.makeId("property"),
        title: field(isEditPage ? "edit-title" : "title"), type,
        status: draft ? "Pending" : (isEditPage ? (demo.getProperties().find((item) => item.id === editId)?.status || "Pending") : "Pending"),
        furnishing: field("furnishing"), description: field(isEditPage ? "edit-desc" : "description"),
        address: field(isEditPage ? "edit-address" : "address"), city, state,
        location: [city, state].filter(Boolean).join(", "), pincode: field(isEditPage ? "edit-pincode" : "pincode"),
        price, area: field(isEditPage ? "edit-area" : "area"),
        beds: Number(field(isEditPage ? "edit-bedrooms" : "bedrooms")) || 0,
        baths: Number(field(isEditPage ? "edit-bathrooms" : "bathrooms")) || 0,
        amenities: [...document.querySelectorAll(".checkbox-grid label")].filter((label) => label.querySelector("input")?.checked).map((label) => label.textContent.trim()),
        image: document.querySelector("#property-image-preview")?.src || demo.getProperties().find((property) => property.id === editId)?.image || "https://images.unsplash.com/photo-1494526585095-c41746248156?auto=format&fit=crop&w=1000&q=80",
        vendorId: session?.id || "",
        isSample: isEditPage ? Boolean(demo.getProperties().find((property) => property.id === editId)?.isSample) : false,
        createdAt: demo.getProperties().find((property) => property.id === editId)?.createdAt || new Date().toISOString(),
        listedAt: new Date().toISOString().slice(0, 10),
      };
    };
    const saveProperty = async (draft = false) => {
      let property = collect(draft);
      const buttons = [...propertyForm.querySelectorAll("button")];
      buttons.forEach((button) => { button.disabled = true; });
      if (window.PropertyProApi?.available) {
        try {
          const response = await window.PropertyProApi.request(
            isEditPage ? `/properties/${encodeURIComponent(property.id)}` : "/properties",
            { method: isEditPage ? "PATCH" : "POST", body: property },
          );
          property = response.property;
        } catch (error) {
          buttons.forEach((button) => { button.disabled = false; });
          showNotice(error.message, "demo-notice");
          return;
        }
      }
      const saved = demo.saveProperty(property);
      if (!saved) {
        buttons.forEach((button) => { button.disabled = false; });
        window.alert("Could not save the property.");
        return;
      }
      demo.setFlash(window.PropertyProApi?.available ? "Property submitted for review." : "Property changes saved in this browser demo.");
      window.location.href = "my-properties.html";
    };
    propertyForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (!propertyForm.reportValidity()) return;
      await saveProperty();
    });
    document.querySelectorAll(".dashboard-main button[type='button']").forEach((button) => {
      if (button.textContent.trim() === "Save Draft") {
        button.addEventListener("click", async () => {
          await saveProperty(true);
        });
      }
    });
  }

  // Confirmation and persistence for saved owner properties; sample rows stay demo-only.
  document.querySelectorAll("[data-delete-property]").forEach((link) => {
    link.addEventListener("click", async (event) => {
      event.preventDefault();
      if (!window.confirm("Remove this property from the browser demo?")) return;
      const id = link.dataset.deleteProperty;
      const target = demo.getProperties().find((property) => property.id === id);
      if (!target || (requiredRole === "owner" && target.vendorId !== session?.id)) {
        showNotice("Access denied. Owners can remove only their own listings.", "demo-notice");
        return;
      }
      if (window.PropertyProApi?.available && !target.isSample) {
        try {
          await window.PropertyProApi.request(`/properties/${encodeURIComponent(id)}`, { method: "DELETE" });
        } catch (error) {
          showNotice(error.message, "demo-notice");
          return;
        }
      }
      demo.deleteProperty(id);
      demo.removeFavoritesForProperty(id);
      const row = link.closest("tr");
      if (row) row.remove();
      showNotice("Property removed from this browser demo.");
    });
  });

  // Add local demo records to the existing admin tables and update visible statistics.
  function appendAdminUser(user) {
    const body = document.querySelector("#admin-users-table tbody");
    const recentBody = document.querySelector("#admin-recent-users tbody");
    const initials = user.name.split(/\s+/).map((part) => part[0]).join("").slice(0, 2).toUpperCase();
    const joined = new Date(user.registeredAt).toLocaleDateString();
    if (body && !body.querySelector(`[data-user-id="${user.id}"]`)) {
      const row = makeElement("tr"); row.dataset.userId = user.id;
      const avatarCell = makeElement("td"); avatarCell.append(makeElement("span", "user-avatar", initials));
      const roleLabel = user.role === "owner" ? "Owner" : user.role === "admin" ? "Admin" : "Buyer";
      [user.id, null, user.name, user.email, user.phone, roleLabel, joined, user.status, window.PropertyProApi?.available ? "Platform account" : "Browser demo"].forEach((value) => {
        row.append(value === null ? avatarCell : makeElement("td", "", value));
      });
      body.append(row);
    }
    if (recentBody && !recentBody.querySelector(`[data-user-id="${user.id}"]`)) {
      const row = makeElement("tr"); row.dataset.userId = user.id;
      [user.name, user.role === "owner" ? "Owner" : user.role === "admin" ? "Admin" : "Buyer", joined, user.status].forEach((value) => row.append(makeElement("td", "", value)));
      recentBody.prepend(row);
    }
  }

  function appendAdminProperty(property) {
    const body = document.querySelector("#admin-properties-table tbody");
    const recentBody = document.querySelector("#admin-recent-properties tbody");
    if (body && !body.querySelector(`[data-property-id="${property.id}"]`)) {
      const row = makeElement("tr"); row.dataset.propertyId = property.id;
      const imageCell = makeElement("td"); const image = makeElement("img");
      image.src = property.image; image.alt = property.title; image.style.width = "72px"; image.style.height = "52px"; image.style.objectFit = "cover"; imageCell.append(image);
      const statusCell = makeElement("td"); statusCell.append(makeElement("span", `status-badge ${statusClass(property.status)}`, property.status || "Pending"));
      const actionsCell = makeElement("td");
      [["Approve", "approve", "action-btn primary"], ["Reject", "reject", "action-btn"], ["Delete", "delete", "action-btn"]].forEach(([label, action, className]) => {
        const link = makeElement("a", className, label); link.href = "#"; link.dataset.propertyAction = action; actionsCell.append(link);
      });
      [imageCell, property.title, "Property Manager", property.location, `$${Number(property.price || 0).toLocaleString()}`, property.type, new Date(property.createdAt || Date.now()).toLocaleDateString(), statusCell, actionsCell]
        .forEach((value) => row.append(value instanceof Node ? value : makeElement("td", "", value)));
      body.prepend(row);
    }
    if (recentBody && !recentBody.querySelector(`[data-property-id="${property.id}"]`)) {
      const row = makeElement("tr"); row.dataset.propertyId = property.id;
      [property.title, "Property Manager", property.status || "Pending", new Date(property.createdAt || Date.now()).toLocaleDateString()]
        .forEach((value) => row.append(makeElement("td", "", value)));
      recentBody.prepend(row);
    }
  }

  function appendAdminInquiry(inquiry) {
    const body = document.querySelector("#admin-inquiries-table tbody");
    if (!body || body.querySelector(`[data-inquiry-id="${inquiry.id}"]`)) return;
    const row = makeElement("tr"); row.dataset.inquiryId = inquiry.id;
    [new Date(inquiry.submittedAt).toLocaleDateString(), inquiry.propertyTitle, inquiry.name, inquiry.email, inquiry.phone, inquiry.message]
      .forEach((value) => row.append(makeElement("td", "", value)));
    const statusCell = makeElement("td"); statusCell.append(makeElement("span", "status-badge status-pending", inquiry.status)); row.append(statusCell);
    const actionCell = makeElement("td"); const action = makeElement("a", "action-btn", "Mark Reviewed");
    action.href = "#"; action.dataset.inquiryAction = inquiry.id; actionCell.append(action); row.append(actionCell);
    body.append(row);
  }

  function updateAdminStats() {
    const users = demo.getUsers();
    const properties = demo.getProperties().filter((property) => !property.deleted);
    const inquiries = demo.getInquiries();
    const summary = window.PropertyProDashboard?.summary();
    document.querySelectorAll(".metric-card").forEach((card) => {
      const label = card.querySelector(".label")?.textContent.trim().toLowerCase();
      const value = card.querySelector("strong");
      if (!value) return;
      if (label === "demo users" || label === "total users" || label === "buyer & owner accounts") value.textContent = String(summary ? summary.users + summary.vendors : users.length);
      if (label === "demo owners" || label === "total owners" || label === "owners") value.textContent = String(summary?.vendors ?? users.filter((user) => user.role === "owner").length);
      if (label === "demo properties" || label === "total properties") value.textContent = String(summary?.properties ?? properties.length);
      if (label === "active demo properties" || label === "active properties" || label === "approved properties") value.textContent = String(summary?.approved ?? properties.filter((property) => property.status === "Available" || property.status === "Approved").length);
      if (label === "pending demo properties" || label === "pending properties" || label === "pending review") value.textContent = String(summary?.pending ?? properties.filter((property) => property.status === "Pending").length);
      if (label === "demo inquiries" || label === "total inquiries") value.textContent = String(summary?.inquiries ?? inquiries.length);
      if (label === "total vendors" || label === "demo vendors") value.textContent = String(summary?.vendors ?? users.filter((user) => user.role === "owner").length);
      if (label === "total bookings") value.textContent = String(summary?.bookings ?? demo.getBookings().length);
      if (label === "pending bookings") value.textContent = String(summary?.pendingBookings ?? demo.getBookings().filter((booking) => booking.status === "Pending").length);
      if (label === "pending" && window.location.pathname.endsWith("/admin/bookings.html")) value.textContent = String(demo.getBookings().filter((booking) => booking.status === "Pending").length);
      if (label === "confirmed") value.textContent = String(demo.getBookings().filter((booking) => booking.status === "Confirmed").length);
      if (label === "cancelled") value.textContent = String(demo.getBookings().filter((booking) => booking.status === "Cancelled").length);
    });
  }

  const adminPropertiesBody = document.querySelector("#admin-properties-table tbody");
  if (adminPropertiesBody) {
    adminPropertiesBody.replaceChildren();
    [...adminPropertiesBody.querySelectorAll("tr")].forEach((row) => {
      const title = row.cells[1]?.textContent.trim();
      if (!title) return;
      const id = `sample-${title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}`;
      const location = row.cells[3]?.textContent.trim() || "";
      let property = demo.getProperties().find((item) => item.id === id);
      if (!property) {
        property = demo.seedSampleProperty({
          id, title, type: row.cells[5]?.textContent.trim() || "Property",
          status: row.cells[7]?.textContent.trim() || "Pending", location,
          price: Number((row.cells[4]?.textContent || "").replace(/[^0-9.]/g, "")) || 0,
          image: row.querySelector("img")?.src || "",
          isSample: true, description: "Sample listing", beds: 0, createdAt: new Date().toISOString(),
        });
      }
      if (property?.deleted) { row.remove(); return; }
      row.dataset.propertyId = id;
      if (property && row.cells[1]) row.cells[1].textContent = property.title;
      if (property && row.cells[3]) row.cells[3].textContent = property.location;
      if (property && row.cells[4]) row.cells[4].textContent = `$${Number(property.price || 0).toLocaleString()}`;
      if (property && row.cells[5]) row.cells[5].textContent = property.type;
      if (property && row.cells[7]?.querySelector(".status-badge")) row.cells[7].querySelector(".status-badge").textContent = property.status;
      const approve = [...row.querySelectorAll(".action-btn")].find((link) => link.textContent.trim() === "Approve");
      if (approve) approve.dataset.propertyAction = "approve";
      const actions = row.cells[8];
      if (actions && !actions.querySelector('[data-property-action="reject"]')) {
        [["Reject", "reject"], ["Delete", "delete"]].forEach(([label, action]) => {
          const link = makeElement("a", "action-btn", label); link.href = "#"; link.dataset.propertyAction = action; actions.append(link);
        });
      }
    });
  }

  const recentPropertiesBody = document.querySelector("#admin-recent-properties tbody");
  if (recentPropertiesBody) {
    recentPropertiesBody.replaceChildren();
    [...recentPropertiesBody.querySelectorAll("tr")].forEach((row) => {
      const title = row.cells[0]?.textContent.trim();
      const property = demo.getProperties().find((item) => item.id === `sample-${(title || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}`);
      if (!property) return;
      if (property.deleted || property.status === "Rejected") row.hidden = true;
      else {
        if (row.cells[0]) row.cells[0].textContent = property.title;
        if (row.cells[2]) row.cells[2].textContent = property.status;
      }
    });
  }

  document.querySelector("#admin-users-table tbody")?.replaceChildren();
  document.querySelector("#admin-recent-users tbody")?.replaceChildren();
  demo.getUsers().forEach(appendAdminUser);
  demo.getProperties().filter((property) => !property.isSample && !property.deleted).forEach(appendAdminProperty);
  demo.getInquiries().forEach(appendAdminInquiry);
  updateAdminStats();

  if (session?.role === "owner" && window.location.pathname.endsWith("/owner/dashboard.html")) {
    const owned = demo.getProperties().filter((item) => item.vendorId === session.id && !item.deleted);
    const ownedIds = new Set(owned.map((item) => item.id));
    const ownedInquiries = demo.getInquiries().filter((item) => ownedIds.has(item.propertyId));
    const ownedBookings = demo.getBookings().filter((item) => item.vendorId === session.id);
    document.querySelectorAll(".dashboard-main .stats-card").forEach((card) => {
      const label = card.querySelector("h3")?.textContent.trim().toLowerCase();
      const value = card.querySelector(".stats-number");
      if (!value) return;
      if (label === "views") value.textContent = "0";
      if (label === "inquiries") value.textContent = String(ownedInquiries.length);
      if (label === "bookings") value.textContent = String(ownedBookings.length);
      if (label === "response rate") value.textContent = "—";
    });
    const recentPropertyGrid = document.querySelector(".dashboard-main .list-card-grid");
    if (recentPropertyGrid) {
      recentPropertyGrid.replaceChildren();
      owned.slice(0, 4).forEach((property) => {
        const card = makeElement("article", "list-card");
        const image = makeElement("img"); image.src = property.image || ""; image.alt = property.title;
        const content = makeElement("div"); content.append(makeElement("h4", "", property.title));
        content.append(makeElement("p", "meta", property.location));
        content.append(makeElement("p", "", `$${Number(property.price || 0).toLocaleString()} · ${property.status}`));
        const edit = makeElement("a", "btn btn-secondary btn-small", "Edit"); edit.href = `edit-property.html?id=${encodeURIComponent(property.id)}`;
        content.append(edit); card.append(image, content); recentPropertyGrid.append(card);
      });
    }
    const inquiryBody = document.querySelector(".dashboard-main table.table tbody");
    if (inquiryBody) {
      inquiryBody.replaceChildren();
      ownedInquiries.forEach((inquiry) => {
        const row = makeElement("tr");
        [inquiry.name, inquiry.propertyTitle, new Date(inquiry.submittedAt).toLocaleDateString()].forEach((value) => row.append(makeElement("td", "", value || "—")));
        const status = makeElement("td"); status.append(makeElement("span", `status-badge ${statusClass(inquiry.status)}`, inquiry.status)); row.append(status);
        const action = makeElement("td", "", "—"); row.append(action); inquiryBody.append(row);
      });
    }
    const bookingPanel = makeElement("section", "panel");
    bookingPanel.style.marginBottom = "24px";
    bookingPanel.append(makeElement("h3", "", "Bookings for my properties"));
    const bookingWrap = makeElement("div", "table-wrap");
    const bookingTable = makeElement("table", "table");
    const bookingHead = makeElement("thead"); const headingRow = makeElement("tr");
    ["Booking", "Property", "Visit Date", "Status"].forEach((label) => headingRow.append(makeElement("th", "", label)));
    bookingHead.append(headingRow); bookingTable.append(bookingHead);
    const bookingBody = makeElement("tbody");
    ownedBookings.forEach((booking) => {
      const row = makeElement("tr");
      [booking.id, booking.propertyTitle, booking.visitDate].forEach((value) => row.append(makeElement("td", "", value || "—")));
      const status = makeElement("td"); status.append(makeElement("span", `status-badge ${statusClass(booking.status)}`, booking.status)); row.append(status); bookingBody.append(row);
    });
    bookingTable.append(bookingBody); bookingWrap.append(bookingTable); bookingPanel.append(bookingWrap);
    document.querySelector(".dashboard-main .metric-grid")?.after(bookingPanel);
    document.querySelectorAll(".dashboard-main .metric-card").forEach((card) => {
      const label = card.querySelector(".label")?.textContent.trim().toLowerCase();
      const value = card.querySelector("strong");
      if (!value) return;
      if (label === "total properties") value.textContent = String(owned.length);
      if (label === "active properties") value.textContent = String(owned.filter((item) => item.status === "Approved").length);
      if (label === "pending properties") value.textContent = String(owned.filter((item) => item.status === "Pending").length);
      if (label === "total inquiries") value.textContent = String(ownedInquiries.length);
      if (label === "bookings") value.textContent = String(ownedBookings.length);
    });
  }

  // User home views show only records tied to the active account.
  if (session?.role === "user") {
    const savedCount = demo.getFavorites().length;
    const inquiryCount = demo.getInquiries().filter((item) => item.userId === session.id).length;
    const bookingCount = demo.getBookings().filter((item) => item.userId === session.id).length;
    document.querySelectorAll(".dashboard-main .metric-card").forEach((card) => {
      const label = card.querySelector(".label")?.textContent.trim().toLowerCase();
      const value = card.querySelector("strong");
      if (!value) return;
      if (label === "saved properties") value.textContent = String(savedCount);
      if (label === "active inquiries") value.textContent = String(inquiryCount);
      if (label === "upcoming viewings") value.textContent = String(bookingCount);
    });
    const userTables = document.querySelectorAll(".dashboard-main table.table tbody");
    if (userTables.length >= 2) {
      userTables[0].replaceChildren(); userTables[1].replaceChildren();
      demo.getBookings().filter((item) => item.userId === session.id).forEach((booking) => {
        const row = makeElement("tr");
        [booking.propertyTitle, booking.visitDate, "Property Owner"].forEach((value) => row.append(makeElement("td", "", value || "—")));
        const cell = makeElement("td"); cell.append(makeElement("span", `status-badge ${statusClass(booking.status)}`, booking.status)); row.append(cell); userTables[0].append(row);
      });
      demo.getInquiries().filter((item) => item.userId === session.id).forEach((inquiry) => {
        const row = makeElement("tr");
        [inquiry.propertyTitle, inquiry.status, new Date(inquiry.submittedAt).toLocaleDateString()].forEach((value) => row.append(makeElement("td", "", value || "—")));
        userTables[1].append(row);
      });
    }
  }

  if (session?.role === "owner" && window.location.pathname.endsWith("/owner/inquiries.html")) {
    const body = document.querySelector(".dashboard-main table tbody");
    if (body) {
      body.replaceChildren();
      const ownedIds = new Set(demo.getProperties().filter((item) => item.vendorId === session.id).map((item) => item.id));
      demo.getInquiries().filter((item) => ownedIds.has(item.propertyId)).forEach((inquiry) => {
        const row = makeElement("tr");
        [inquiry.name, inquiry.propertyTitle, inquiry.message, inquiry.status].forEach((value) => row.append(makeElement("td", "", value || "—")));
        const actionCell = makeElement("td");
        if (inquiry.status !== "Reviewed" && inquiry.status !== "Closed") {
          const action = makeElement("button", "action-btn primary", "Mark Reviewed");
          action.type = "button";
          action.dataset.inquiryAction = inquiry.id;
          actionCell.append(action);
        }
        row.append(actionCell);
        body.append(row);
      });
    }
  }

  // Render seeded bookings from JSON/localStorage and allow admin status updates.
  const bookingTable = window.location.pathname.endsWith("/admin/bookings.html")
    ? document.querySelector(".dashboard-main table.table") : null;
  if (bookingTable) {
    const body = bookingTable.querySelector("tbody");
    body?.replaceChildren();
    demo.getBookings().forEach((booking) => {
      const row = makeElement("tr"); row.dataset.bookingId = booking.id;
      [booking.id, booking.userName, booking.propertyTitle, "Property Manager", booking.bookingDate, booking.visitDate].forEach((value) => row.append(makeElement("td", "", value || "—")));
      const status = makeElement("td"); status.append(makeElement("span", `status-badge ${statusClass(booking.status)}`, booking.status)); row.append(status);
      const actions = makeElement("td");
      if (booking.status === "Pending") { const confirm = makeElement("button", "action-btn primary", "Confirm"); confirm.type = "button"; confirm.dataset.bookingStatus = "Confirmed"; actions.append(confirm); }
      if (booking.status === "Confirmed") { const complete = makeElement("button", "action-btn primary", "Complete"); complete.type = "button"; complete.dataset.bookingStatus = "Completed"; actions.append(complete); }
      row.append(actions); body?.append(row);
    });
    document.querySelectorAll("[data-booking-status]").forEach((button) => button.addEventListener("click", async () => {
      const row = button.closest("tr");
      if (!window.confirm(`${button.dataset.bookingStatus} this booking?`)) return;
      if (window.PropertyProApi?.available) {
        try {
          await window.PropertyProApi.request(`/bookings/${encodeURIComponent(row.dataset.bookingId)}`, {
            method: "PATCH",
            body: { status: button.dataset.bookingStatus },
          });
        } catch (error) {
          showNotice(error.message, "demo-notice");
          return;
        }
      }
      if (!demo.updateBooking(row.dataset.bookingId, button.dataset.bookingStatus)) return;
      window.location.reload();
    }));
  }

  document.querySelectorAll("[data-property-action]").forEach((link) => {
    link.addEventListener("click", async (event) => {
      event.preventDefault();
      const row = link.closest("tr"); const id = row?.dataset.propertyId;
      const property = demo.getProperties().find((item) => item.id === id);
      if (!property) return;
      const action = link.dataset.propertyAction;
      if (action === "delete") {
        if (!window.confirm(`Delete ${property.title} from this browser demo?`)) return;
        if (window.PropertyProApi?.available && !property.isSample) {
          try {
            await window.PropertyProApi.request(`/properties/${encodeURIComponent(id)}`, { method: "DELETE" });
          } catch (error) {
            showNotice(error.message, "demo-notice");
            return;
          }
        }
        demo.deleteProperty(id); demo.removeFavoritesForProperty(id); row.remove();
      } else {
        const status = action === "approve" ? "Approved" : "Rejected";
        if (status === "Rejected" && !window.confirm(`Reject ${property.title}?`)) return;
        if (window.PropertyProApi?.available && !property.isSample) {
          try {
            await window.PropertyProApi.request(`/properties/${encodeURIComponent(id)}`, { method: "PATCH", body: { status } });
          } catch (error) {
            showNotice(error.message, "demo-notice");
            return;
          }
        }
        demo.saveProperty({ ...property, status });
        const badge = row.querySelector(".status-badge");
        if (badge) { badge.textContent = status; badge.className = `status-badge ${statusClass(status)}`; }
      }
      updateAdminStats();
      showNotice("The demo property record was updated in this browser.");
    });
  });

  document.querySelectorAll("[data-inquiry-action]").forEach((button) => {
    button.addEventListener("click", async (event) => {
      event.preventDefault();
      const inquiry = demo.getInquiries().find((item) => item.id === button.dataset.inquiryAction);
      if (!inquiry) return;
      if (window.PropertyProApi?.available) {
        try {
          await window.PropertyProApi.request(`/inquiries/${encodeURIComponent(inquiry.id)}`, {
            method: "PATCH",
            body: { status: "Reviewed" },
          });
        } catch (error) {
          showNotice(error.message, "demo-notice");
          return;
        }
      }
      if (!demo.updateInquiry(inquiry.id, { status: "Reviewed" })) return;
      const badge = button.closest("tr")?.querySelector(".status-badge");
      if (badge) { badge.textContent = "Reviewed"; badge.className = "status-badge status-active"; }
      button.disabled = true;
      button.textContent = "Reviewed";
      showNotice("Inquiry status updated in this browser demo.");
    });
  });

  document.querySelectorAll(".dashboard-main .action-btn").forEach((link) => {
    if (link.dataset.propertyAction) return;
    const action = link.textContent.trim();
    if (action === "Delete" && !link.dataset.deleteProperty && !link.dataset.propertyAction) {
      link.addEventListener("click", (event) => {
        event.preventDefault();
        const row = link.closest("tr");
        if (window.confirm("Hide this sample row until the page is reloaded?")) row.hidden = true;
      });
    } else if (window.location.pathname.includes("/admin/") && ["Approve", "Confirm", "Complete", "Activate"].includes(action)) {
      link.addEventListener("click", (event) => {
        event.preventDefault();
        if (!window.confirm(`${action} this sample record for this browser view?`)) return;
        const next = action === "Approve" ? "Approved" : action === "Confirm" ? "Confirmed" : action === "Complete" ? "Completed" : "Active";
        link.textContent = next;
        const badge = link.closest("tr")?.querySelector(".status-badge");
        if (badge) badge.textContent = next;
        showNotice(`${next} for this browser view. This does not update a server.`);
      });
    }
  });

  document.querySelectorAll(".owner-form").forEach((form) => {
    if (window.location.pathname.endsWith("/owner/profile.html")) return;
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      if (!form.reportValidity()) return;
      showNotice("Form values checked. This page does not save owner profile/settings data yet.");
    });
  });

  const ownerProfileForm = window.location.pathname.endsWith("/owner/profile.html")
    ? document.querySelector(".owner-form") : null;
  if (ownerProfileForm && session) {
    const account = demo.getUsers().find((user) => user.id === session.id);
    const nameField = ownerProfileForm.querySelector("#name");
    const emailField = ownerProfileForm.querySelector("#email");
    const phoneField = ownerProfileForm.querySelector("#phone");
    if (nameField) nameField.value = session.name;
    if (emailField) emailField.value = session.email;
    if (phoneField) phoneField.value = account?.phone || "";
    ownerProfileForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (!ownerProfileForm.reportValidity()) return;
      const changes = { name: nameField?.value || "", phone: phoneField?.value || "" };
      if (window.PropertyProApi?.available) {
        try {
          await window.PropertyProApi.request("/users/me", { method: "PATCH", body: changes });
        } catch (error) {
          showNotice(error.message, "demo-notice");
          return;
        }
      }
      if (!demo.updateProfile(changes)) {
        showNotice("Could not save your profile.", "demo-notice");
        return;
      }
      showNotice(window.PropertyProApi?.available ? "Profile saved." : "Profile saved in this browser demo.");
      window.setTimeout(() => window.location.reload(), 400);
    });
  }

  const profileForm = document.querySelector("#user-profile-form");
  if (profileForm && session) {
    document.querySelector("#profile-name").value = session.name;
    document.querySelector("#profile-email").value = session.email;
    const profile = demo.getUsers().find((user) => user.id === session.id);
    document.querySelector("#profile-phone").value = profile?.phone || "";
    profileForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (!profileForm.reportValidity()) return;
      const changes = { name: document.querySelector("#profile-name").value, phone: document.querySelector("#profile-phone").value };
      if (window.PropertyProApi?.available) {
        try {
          await window.PropertyProApi.request("/users/me", { method: "PATCH", body: changes });
        } catch (error) {
          const status = document.querySelector("#profile-status");
          status.textContent = error.message;
          status.className = "notice demo-notice";
          return;
        }
      }
      const saved = demo.updateProfile(changes);
      const status = document.querySelector("#profile-status");
      status.textContent = saved ? (window.PropertyProApi?.available ? "Profile saved." : "Profile saved in this browser demo.") : "Could not save profile changes.";
      if (saved) window.setTimeout(() => window.location.reload(), 400);
    });
  }

  // The existing dashboard table search remains available on all sample tables.
  const search = document.querySelector(".search-box-small");
  const table = document.querySelector(".dashboard-main table.table");
  if (search && table) {
    if (["search", "search property", "search users", "search booking"].includes(search.value.toLowerCase())) search.value = "";
    const rows = [...table.querySelectorAll("tbody tr")];
    const filters = [...document.querySelectorAll(".toolbar-actions select")];
    const filterRows = () => {
      const term = search.value.trim().toLowerCase();
      const selected = filters.map((select) => select.options[select.selectedIndex].text.trim())
        .map((value) => value.includes(":") ? value.split(":").slice(1).join(":").trim() : value)
        .filter((value) => value && !/^all(\s|$)/i.test(value));
      rows.forEach((row) => {
        const text = row.textContent.toLowerCase();
        row.hidden = !text.includes(term) || selected.some((value) => !text.includes(value.toLowerCase()));
      });
    };
    search.addEventListener("input", filterRows);
    filters.forEach((select) => select.addEventListener("change", filterRows));
  }

  // Keep tables and statistics fresh if another open tab changes local demo data.
  window.addEventListener("storage", () => window.location.reload());
});
