# Real Estate Property Management Platform

A full-stack property platform for buyers, property owners, and administrators to discover, manage, and review real estate listings.

## Overview

The platform provides distinct buyer, owner, and administrator workspaces backed by a Node.js API and persistent SQLite database. The API handles authentication, role checks, listings, inquiries, viewings, and saved properties.

## Features

- Public property discovery and details
- Buyer accounts, saved listings, inquiries, and viewing requests
- Owner listings, status tracking, and inquiry management
- Admin listing review and booking management
- Persistent SQLite storage and server-side authorization
- Responsive dashboard styling with distinct role workspaces

## Technologies

- HTML, CSS, and vanilla JavaScript
- Node.js built-in HTTP server and SQLite (`node:sqlite`)
- Git and GitHub

## Run locally

Requires Node.js 22.13 or newer. From the repository root, start the app:

```sh
ADMIN_EMAIL=admin@example.com ADMIN_PASSWORD='choose-a-unique-password-of-12-chars-or-more' npm start
```

Open `http://localhost:3000`. The app creates `REAL ESTATE PROPERTY MANAGEMENT PLATFORM/backend/data/propertypro.sqlite3` and imports the JSON files in `data/` on first launch. Seed buyer and owner accounts use `DEMO_PASSWORD`, which defaults to `demo123` for local development. Set a unique `DEMO_PASSWORD` before exposing the app to anyone else; it is only applied when the database is first seeded. The administrator is created from `ADMIN_EMAIL` and `ADMIN_PASSWORD`; admin accounts cannot be self-registered. `PORT`, `HOST`, and `DATABASE_PATH` can override the default server address and database location.

No third-party packages are required. The generated SQLite database is local and is excluded from Git.

The app also runs without its API as a browser-only preview when opened with a static server. In that mode, changes remain in that browser's localStorage and are not shared; this fallback is for preview only.

## Deployment

### Vercel

The root `vercel.json` maps the repository root to the frontend in `REAL ESTATE PROPERTY MANAGEMENT PLATFORM` and routes `/api/*` to a Node.js function. Vercel uses Node.js 22 or newer for the function, which is required for the built-in `node:sqlite` module. Configure `ADMIN_EMAIL`, `ADMIN_PASSWORD` (12-128 characters), and `DEMO_PASSWORD` in the Vercel project’s Environment Variables, then redeploy. The API returns HTTP 503 until all three are configured.

The Vercel adapter stores SQLite at `/tmp/propertypro.sqlite3`. Vercel’s function filesystem is temporary and isolated per function instance, so SQLite data and login sessions are not shared reliably between instances and may disappear when an instance is recycled. This is suitable only for a low-traffic demonstration; use a managed database for reliable multi-instance operation and durable data.

### Render alternative

The root `render.yaml` defines a free web service using the long-running Node server and `/api/health` as its health check. Free Render instances can sleep when idle and their filesystem is ephemeral, so accounts and changes may be lost on restart or redeploy. For persistent data, use a paid persistent disk or move to a managed database. SQLite is intended for a single application instance.

## Roles and sample accounts

Buyer and Owner seed accounts use the configured `DEMO_PASSWORD`:

| Role | Email | Dashboard |
| --- | --- | --- |
| Buyer | `user@propertypro.demo` | `user/dashboard.html` |
| Owner | `vendor@propertypro.demo` | `owner/dashboard.html` |
| Owner | `raj.vendor@propertypro.demo` | `owner/dashboard.html` |

Buyers can browse and save approved listings, send inquiries, and request viewings. Owners can create and manage only their own listings and respond to inquiries for their properties. Admins can review listings and manage bookings and users. New and edited owner listings require admin approval before they appear publicly.

Passwords are hashed with Node's `scrypt`; the browser receives an HttpOnly, SameSite session cookie, while only a digest of the session token is stored in SQLite. Every protected API operation checks the signed-in role and record ownership server-side. Client-side dashboard checks are presentation only.

## API and verification

Core endpoints include:

- `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/logout`
- `GET /api/bootstrap`
- `GET/POST /api/properties` and `GET/PATCH/DELETE /api/properties/:id`
- `POST /api/inquiries` and `PATCH /api/inquiries/:id`
- `PATCH /api/bookings/:id`
- `GET/PUT/DELETE /api/favorites/:propertyId`
- `GET /api/admin/summary`

Run the backend/API tests with:

```sh
npm test
```

For a manual check, create buyer and owner accounts, sign in to each workspace, submit an owner listing, approve it as admin, then submit an inquiry/viewing as a buyer. Restart the server to confirm SQLite persistence.

## Team modules

| Module | Team Member | Responsibilities |
| --- | --- | --- |
| User/Public | **Nancy Paul** | Homepage, Login, Registration, Inquiry |
| Property | **Naitik** | Property Listing, Property Details |
| Owner | **Mrityunjay** | Owner Dashboard, Add/Edit/Manage Properties |
| Admin | **Muskan** | Admin Dashboard, Users, Properties, Bookings |

Reusable frontend modules: `js/auth.js` handles login feedback, `js/properties.js` handles browsing filters, `js/dashboard.js` provides dashboard summaries, and `js/script.js` owns shared page interactions and API bootstrap.
