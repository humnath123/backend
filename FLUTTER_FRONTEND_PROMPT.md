# eBlood Complete Frontend Prompt (Google AI Studio / Flutter)

## Project Overview
Build the complete **eBlood** frontend application (full blood donation, blood bank inventory, campaign, and emergency response platform) connected to the existing Node.js + Express + PostgreSQL backend API.

This prompt is structured so you can paste it directly into **Google AI Studio** or use it to build a **Flutter** (Web + Android + iOS) / **React + TypeScript** frontend with full feature parity across all 5 role dashboards, the Super-Admin dashboard, shared platform tools, and the 5 standout differentiators.

---

## Base Configuration & API Conventions
- **Local Web / Desktop**: `http://localhost:3000/api`
- **Android Emulator**: `http://10.0.2.2:3000/api`
- **Production**: `https://<your-render-domain>/api`
- **Health Check**: `GET /health`
- **Swagger Docs**: `GET /api-docs`

### Standard Response Envelope
All endpoints return JSON in this shape:
- **Success**: `{ "status": "success", "code": 200, "data": ..., "message": "..." }`
- **Paginated**: `{ "status": "success", "code": 200, "data": { "items": [...], "pagination": { "limit": 20, "offset": 0, "total": 100, "hasMore": true } }, "message": "..." }`
- **Error**: `{ "status": "error", "code": 400|401|403|404|409|429|500, "message": "...", "fieldErrors": { ... } }`

### Client Rules
- Attach `Authorization: Bearer <accessToken>` on all protected requests.
- On `401`, attempt `POST /api/auth/refresh` with `{ "refreshToken": "..." }`; if refresh fails, clear stored tokens and redirect to Login.
- Handle `429` (rate limit) gracefully with retry feedback.
- Role routing based on `user.role` (`CUSTOMER`, `HOSPITAL`, `BLOOD_BANK`, `NGO`, `ORGANIZATION`, `BUSINESS`, `ADMIN`).
- Keep **Hospital** and **Blood Bank** strictly separate dashboards (Hospitals manage patient care, requests, and clinical donations; Blood Banks manage blood units, barcode/QR, components, cold-chain, crossmatching, and distribution).

---

## Authentication, Onboarding & Locations
- **Login**: `POST /api/auth/login` (`{ email, password }`)
- **Admin 2FA OTP** (optional/admin flow): `POST /api/auth/admin/otp/send`, `POST /api/auth/admin/otp/verify`
- **Google Sign-In**: `POST /api/auth/google-login` (`{ idToken }`)
- **Current User**: `GET /api/auth/me`
- **Token Refresh & Logout**: `POST /api/auth/refresh`, `POST /api/auth/logout`, `POST /api/auth/logout-all`
- **Email Verification**: `POST /api/auth/verify-email`
- **Forgot / Reset Password**:
  - `POST /api/auth/forgot-password` -> `POST /api/auth/verify-reset-code` -> `POST /api/auth/reset-password`
  - `POST /api/auth/password-reset-request` -> `POST /api/auth/password-reset`
- **Account Deactivation**: `POST /api/auth/deactivate` (`{ password }`)
- **Role Registration Flows** (with Nepal Location Dropdowns):
  - Location Cascading Pickers: `GET /api/locations/provinces`, `GET /api/locations/provinces/:id/districts`, `GET /api/locations/districts/:id/municipalities`
  - Patient / Donor: `POST /api/auth/register-customer`
  - Hospital (Pending Admin Approval): `POST /api/auth/register-hospital`, resubmit `POST /api/hospitals/:id/resubmit`
  - Blood Bank (Pending Admin Approval): `POST /api/blood-banks/register` (or `/api/auth/register-blood-bank`), resubmit `POST /api/blood-banks/:id/resubmit`
  - NGO (Auto-login as `UNVERIFIED`): `POST /api/ngos/register` (or `/api/auth/register-ngo`), resubmit `POST /api/ngos/:id/resubmit`
  - Organization / Institution (College, Company, Club): `POST /api/organizations/register`, resubmit `POST /api/organizations/:id/resubmit`
  - Business Partner (Offers/Rewards): `POST /api/businesses/register`

---

## 1. Patient / Donor Dashboard (`role: CUSTOMER`)
Provide a unified dashboard with a clear switcher/tabs between **Patient** and **Donor** tools:

### Patient Tools
- **Find Available Blood**:
  - Public/authenticated stock search: `GET /api/blood-availability?blood_group=&component=&district_id=&lat=&lon=`
  - Connected network search: `GET /api/network/stock?bloodGroup=&component=&latitude=&longitude=&radiusKm=&surplusOnly=true`
  - Subscribe to shortage alert: `POST /api/blood-availability/notify`
- **Create Blood & Emergency SOS Requests**:
  - Standard / Emergency request: `POST /api/blood-requests` (`priority: "NORMAL" | "EMERGENCY"`)
  - 1-Tap Emergency SOS: `POST /api/blood-requests/sos`
- **Track Request Status & History**:
  - Request history: `GET /api/blood-requests/user/my-requests` and `GET /api/blood-requests`
  - Request details & visual timeline: `GET /api/blood-requests/:id`, `GET /api/blood-requests/:id/timeline`
  - Real-time status updates (SSE): `GET /api/blood-requests/:id/stream`
  - Cancel request: `PUT /api/blood-requests/:id/cancel`
- **View Nearby Hospitals & Blood Banks**:
  - `GET /api/customer/nearby?latitude=&longitude=&radiusKm=&limit=`
- **View Donor Responses**:
  - `GET /api/customer/invitations` (responses from donors invited to the patient's requests)
- **Save Favorite Hospitals**:
  - `GET /api/customer/favorites`, `POST /api/customer/favorites` (`{ hospitalId, notifyOnShortage }`), `DELETE /api/customer/favorites/:id`
- **Emergency Contact Information**:
  - `GET /api/customer/emergency-contacts`, `POST /api/customer/emergency-contacts`, `PUT /api/customer/emergency-contacts/:id`, `DELETE /api/customer/emergency-contacts/:id`

### Donor Tools
- **Donor Profile, Blood Group & Availability Toggle**:
  - `GET /api/customer/me`, `PATCH /api/customer/profile-details`, `PATCH /api/customer/profile-pic`
  - Quick toggle: `PATCH /api/customer/availability` (`{ available: true|false }`)
- **Nearby Blood Requests & Emergency Broadcasts**:
  - Nearby open requests (compatible or filtered): `GET /api/customer/nearby-requests?compatible=true&priority=&radiusKm=`
  - Active SOS requests: `GET /api/blood-requests/sos/active`
  - Received donor invitations: `GET /api/donor-matching/mine`
  - Received emergency broadcasts: `GET /api/broadcasts/mine`
- **Accept or Reject Invitations / Broadcasts**:
  - Direct invitation response: `PUT /api/donor-matching/:id/accept`, `PUT /api/donor-matching/:id/decline`
  - Emergency broadcast response: `PATCH /api/broadcasts/:id/respond` (`{ response: "ACCEPTED" | "DECLINED" }`)
- **Donation Appointment Booking**:
  - `GET /api/customer/appointments`, `POST /api/customer/appointments` (hospital, blood bank, or camp), `GET /api/customer/appointments/:id`, `PATCH /api/customer/appointments/:id` (reschedule or cancel)
- **Donation History & Count**:
  - `GET /api/donations` (returns list, yearly timeline, and certificate links)
- **Digital Donation Certificates & Digital Donor Identity**:
  - Donor certificates: `GET /api/certificates/user/:userId`, `GET /api/certificates/:id`, `GET /api/certificates/:id/download` (PDF), `GET /api/certificates/verify/:code`
  - Digital Donor ID Card + QR: `GET /api/donor/id-card/:userId`, `GET /api/donor/id-card/:userId/download` (PDF), `GET /api/donor/verify/:donorId`
  - Cryptographically signed Donor QR payload: `GET /api/donor/signature/:userId`, `GET /api/donor/verify-signature?payload=&signature=`
- **Next Eligible Donation Date**:
  - `GET /api/customer/eligibility` and `GET /api/donor/eligibility/:userId` (countdown, medical guidelines, deferral status)
- **Donor Badges, Achievements, Rewards & Leaderboards**:
  - `GET /api/badges`, `GET /api/badges/earned`, `GET /api/achievements`
  - `GET /api/leaderboard/monthly`, `GET /api/leaderboard/all-time`
  - `GET /api/rewards`, `POST /api/rewards/:id/claim`, `GET /api/promo-codes/mine`
- **Privacy & Location-Sharing Controls**:
  - `GET /api/customer/privacy`, `PUT /api/customer/privacy` (`shareLocation`, `searchableByHospitals`, `allowEmergencyBroadcast`, `showInLeaderboard`)
- **Upcoming Camps & AI Assistant**:
  - Browse & join camps: `GET /api/camps`, `GET /api/camps/calendar`, `GET /api/camps/geojson`, `POST /api/camps/:campId/register`, `DELETE /api/camps/:campId/register`
  - eBlood AI Chat & Knowledge Base: `POST /api/ai/chat`, `GET /api/ai/conversations`, `GET /api/ai/suggested-questions`, `GET /api/ai/tip`, `GET /api/ai/knowledge/categories`, `GET /api/ai/knowledge/search`

---

## 2. Hospital Dashboard (`role: HOSPITAL`)
- **Hospital Profile & Verification Status**:
  - `GET /api/hospital/profile`, `PUT /api/hospital/profile`
- **Dashboard Analytics**:
  - `GET /api/hospital/analytics?days=30` (requests, fill rate, emergency count, donations, inventory, transfers, average response time)
- **Blood Inventory Management (8 Blood Groups x Components)**:
  - `GET /api/hospital/inventory`, `POST /api/hospital/inventory` (`mode: "ADD" | "SET"`)
  - Par (minimum stock) levels: `GET /api/hospital/inventory/par`, `PUT /api/hospital/inventory/par`
- **Blood Stock Expiry Alerts & Low-Stock Alerts**:
  - `GET /api/hospital/inventory/alerts?unread=true`, `POST /api/hospital/inventory/alerts/:id/read`
- **Create Emergency Requests & Manage Incoming Requests**:
  - Create standard/SOS request: `POST /api/blood-requests`, `POST /api/blood-requests/sos`
  - Hospital request queue: `GET /api/hospital/requests`, `PATCH /api/hospital/requests/:id`
  - Accept / Reject / Cancel: `PUT /api/blood-requests/:id/accept`, `PUT /api/blood-requests/:id/reject`, `PUT /api/blood-requests/:id/cancel`
- **Smart Donor Matching, Invitations & Emergency Broadcasts**:
  - Scored donor matches: `GET /api/requests/:id/matches` and `GET /api/donor-matching/smart`
  - Invite / notify matched donors: `POST /api/donor-matching/invite`, `POST /api/donor-matching/notify-matched`
  - Emergency Blood Broadcast + live response monitor: `POST /api/requests/:id/broadcast`, `GET /api/requests/:id/broadcast`
- **Donor Appointment Scheduling**:
  - `GET /api/hospital/appointments?status=&date=`, `POST /api/hospital/appointments/:id/status` (`CONFIRM | COMPLETE | NO_SHOW | CANCEL`)
- **Donation Records & Blood Collection Management**:
  - `GET /api/hospital/donations`, `POST /api/hospital/collections` (records collection, updates donor eligibility, optionally adds to inventory)
  - Confirm/upload donation result & trigger certificate: `POST /api/donations/:id/confirm`, `POST /api/donations/:id/result`
- **Blood Issue & Distribution Records**:
  - `GET /api/hospital/issues`, `POST /api/hospital/issues` (records patient/ward issue, crossmatch ref, atomically deducts inventory)
- **Staff Management & Granular Permissions**:
  - `GET /api/hospital/staff`, `POST /api/hospital/staff`, `PATCH /api/hospital/staff/:id`, `DELETE /api/hospital/staff/:id`
  - Invites: `POST /api/hospital/staff/invite`, `POST /api/hospital/staff/accept-invite`
- **Multiple Hospital Branches**:
  - `GET /api/hospital/branches`, `POST /api/hospital/branches`, `PUT /api/hospital/branches/:id`, `DELETE /api/hospital/branches/:id`
- **Inter-Hospital & Network Blood Transfers**:
  - Search network stock: `GET /api/network/stock`
  - Transfers: `GET /api/hospital/transfers`, `POST /api/hospital/transfers`, `PATCH /api/hospital/transfers/:id` (`APPROVE | REJECT | DISPATCH | RECEIVE | CANCEL`)
- **Hospital Events & Donation Camps**:
  - `GET /api/hospital/camps`, `POST /api/camps`, `PUT /api/camps/:campId/status`, `GET /api/camps/:campId/registrations`, `GET /api/camps/:campId/report`, `GET /api/camps/:campId/report/pdf`
- **Downloadable Reports & Audit Logs**:
  - Reports (`requests`, `donations`, `inventory`, `transfers`, `issues`): `GET /api/hospital/reports/:kind?format=csv|json`
  - Scoped audit logs: `GET /api/hospital/audit-logs`
- **AI Blood Demand Forecasting**:
  - `GET /api/hospital/forecast?horizonDays=7|14|30`

---

## 3. NGO Dashboard (`role: NGO`)
- **NGO Registration, Verification & Profile**:
  - `GET /api/ngo/profile`, `PUT /api/ngo/profile`
- **Donation Campaign Creation, Camp Management & Event Scheduling**:
  - Create & schedule camp: `POST /api/camps` (`organizer_type: "NGO"`)
  - List, edit & update camp status: `GET /api/ngo/camps`, `PATCH /api/ngo/camps/:id`, `PUT /api/camps/:campId/status`
- **Campaign Posters, Sharing & Notifications**:
  - Poster (`bannerUrl`) via `PATCH /api/ngo/camps/:id`, share metadata/link: `GET /api/ngo/camps/:id/share`
  - Notify camp registrants & volunteers: `POST /api/ngo/camps/:id/notify`
- **Volunteer Registration & Management**:
  - `GET /api/ngo/camps/:id/volunteers`, `POST /api/ngo/camps/:id/volunteers`, `PATCH /api/ngo/camps/:id/volunteers/:volunteerId` (role/hours), `DELETE /api/ngo/camps/:id/volunteers/:volunteerId`
- **Donor Registration & Camp Attendance Tracking**:
  - Camp donors: `GET /api/ngo/camps/:id/donors`, `POST /api/ngo/camps/:id/donors`
  - Attendance check-in (QR / Manual): `GET /api/ngo/camps/:id/attendance`, `POST /api/ngo/camps/:id/attendance`
- **Hospital & Blood Bank Partnerships**:
  - `GET /api/ngo/partners`, `POST /api/ngo/partners`, `PATCH /api/ngo/partners/:id`
- **Donation Targets, Progress & Campaign Analytics**:
  - `PUT /api/ngo/camps/:id/targets`, `GET /api/ngo/camps/:id/progress`
  - Analytics & CSV export: `GET /api/ngo/analytics`, `GET /api/ngo/report`, `GET /api/camps/:campId/report/pdf`
- **Certificates for Volunteers**:
  - Issue & list: `POST /api/ngo/camps/:id/volunteers/:volunteerId/certificate`, `GET /api/ngo/camps/:id/certificates`
  - Download PDF & Verify QR: `GET /api/certificates/volunteer/:id/download`, `GET /api/certificates/volunteer/verify/:code`
- **Financial Transparency Reports** (when fundraising is enabled by platform settings):
  - `GET /api/ngo/finances`, `POST /api/ngo/finances` (`INCOME` / `EXPENSE` ledger with balance & camp breakdown)

---

## 4. Blood Bank Dashboard (`role: BLOOD_BANK`)
- **Blood Bank Profile & Verification**:
  - `GET /api/bloodbank/profile`, `PUT /api/bloodbank/profile`
- **Blood Collection Records, Unit ID & Barcode/QR Scanning**:
  - List & filter units: `GET /api/bloodbank/units?status=&bloodGroup=&component=&expiringInDays=`
  - Record collected unit (auto-generates `unitCode`, `barcode`, `qrPayload`, screening & expiry): `POST /api/bloodbank/units`
  - Scan / lookup by barcode: `GET /api/bloodbank/units/scan/:barcode`
- **Blood Group & Component Inventory (`WHOLE_BLOOD`, `RBC`, `PLATELETS`, `PLASMA`)**:
  - `GET /api/bloodbank/inventory/components`
- **Collection, Expiry & Quarantined Stock Management**:
  - Expiring units: `GET /api/bloodbank/units/expiring?days=7`
  - Status state machine (`QUARANTINED -> TESTING -> AVAILABLE -> RESERVED -> CROSSMATCHED -> ISSUED | EXPIRED | DISCARDED`): `PATCH /api/bloodbank/units/:id/status`
  - Discard unit: `POST /api/bloodbank/units/:id/discard`
  - Bulk expire overdue units: `POST /api/bloodbank/units/expire-overdue`
- **Storage Temperature Records (Cold-Chain)**:
  - `GET /api/bloodbank/temperature?breaches=true`, `POST /api/bloodbank/temperature`
- **Compatibility & Crossmatch Records**:
  - `GET /api/bloodbank/crossmatch`, `POST /api/bloodbank/crossmatch` (`IMMEDIATE_SPIN | AHG | GEL`, `COMPATIBLE | INCOMPATIBLE | INCONCLUSIVE`)
- **Blood Reservations**:
  - `GET /api/bloodbank/reservations`, `POST /api/bloodbank/reservations`, `PATCH /api/bloodbank/reservations/:id` (`CONFIRM | RELEASE`)
- **Blood Issue & Dispatch**:
  - `GET /api/bloodbank/issues`, `POST /api/bloodbank/issues` (courier/ambulance/pickup, driver info, auto-marks unit `ISSUED`)
  - Transport & live delivery tracking: `GET/POST /api/deliveries`, `PUT /api/deliveries/:id/status`, `POST/GET /api/deliveries/:id/location`, `POST /api/deliveries/:id/temperature`
- **Stock Transfers Between Blood Banks & Hospitals**:
  - Network stock search: `GET /api/network/stock`
  - Transfers: `GET /api/bloodbank/transfers`, `POST /api/bloodbank/transfers`, `PATCH /api/bloodbank/transfers/:id`
- **Hospital Supply Requests**:
  - `GET /api/bloodbank/supply-requests`, `POST /api/bloodbank/supply-requests/:id/fulfill`
- **Donor Management & Screening**:
  - `GET /api/bloodbank/donors?search=&bloodGroup=`, `PATCH /api/bloodbank/donors/:userId/screening` (`CLEARED | DEFERRED | PENDING | EXPIRED`)
- **Collection Camp Management**:
  - `GET /api/bloodbank/camps`, `POST /api/camps`
- **Inventory Audit Trail & Stock Shortage Forecasting**:
  - Audit trail (JSON or `?format=csv`): `GET /api/bloodbank/audit-trail`
  - Shortage forecast: `GET /api/bloodbank/forecast?horizonDays=7|14|30`

---

## 5. Organization / Business Dashboard (`role: ORGANIZATION` / `BUSINESS`)
- **Organization Profile & Verification**:
  - `GET /api/organization/profile`, `PUT /api/organization/profile`
- **Employee / Student Registration & Bulk Import**:
  - `GET /api/organization/members`, `POST /api/organization/members`, `POST /api/organization/members/import`, `PATCH /api/organization/members/:id`
- **Corporate / Institutional Campaigns & Event Scheduling**:
  - `GET /api/organization/campaigns`, `POST /api/organization/campaigns`, `PATCH /api/organization/campaigns/:id`
  - Link/create public camp: `POST /api/camps`
- **Hospital & NGO Partnerships**:
  - `GET /api/organization/partners`, `POST /api/organization/partners`, `PATCH /api/organization/partners/:id`
- **Participant Management, Tracking & Campaign Performance**:
  - `GET /api/organization/campaigns/:id/participants`, `POST /api/organization/campaigns/:id/participation`
  - `GET /api/organization/campaigns/:id/performance` (status & department breakdown)
- **Bulk Event Invitations & Announcements**:
  - `POST /api/organization/campaigns/:id/invite`
  - `GET /api/organization/announcements`, `POST /api/organization/announcements`
- **Organization Impact Reports & Downloadable CSR Reports**:
  - `GET /api/organization/report?from=&to=&format=json|csv`
- **Certificates for Participating Members**:
  - `POST /api/organization/campaigns/:id/certificates`, `GET /api/organization/certificates`
  - PDF download & QR verify: `GET /api/certificates/organization/:id/download`, `GET /api/certificates/organization/verify/:code`
- **Business Partner Rewards (if `role: BUSINESS`)**:
  - `POST /api/offers`, `GET /api/offers/mine`, `POST /api/promo-codes/:code/redeem`, `GET /api/offers/:id/redemptions`

---

## 6. Features Shared by All Dashboards (Global Header / Drawer / Settings)
Available across every role workspace:
- **Notifications**: `GET /api/notifications`, `PUT /api/notifications/read-all`, `PUT /api/notifications/:id/read`, `DELETE /api/notifications/:id`, `GET/PUT /api/notifications/preferences`
- **Profile Management**: `GET /api/auth/me`, `PATCH /api/profile` (works for all roles)
- **Secure Login**: JWT access/refresh + Google Sign-In (`POST /api/auth/login`, `POST /api/auth/google-login`, `POST /api/auth/refresh`)
- **Support Centre & Feedback / Complaints**:
  - Tickets: `GET /api/support/tickets`, `POST /api/support/tickets` (categories include `COMPLAINT`, `ACCOUNT`, `DONATION`, `REQUEST`, `APP`, `CERTIFICATE`, `OTHER`), `GET /api/support/tickets/:id`, `POST /api/support/tickets/:id/messages`, `PATCH /api/support/tickets/:id`
  - Star-rating feedback: `POST /api/feedback`
- **Activity History**: `GET /api/activity`
- **Privacy Settings**: `GET/PUT /api/customer/privacy`
- **Help & FAQ (EN/NE)**: `GET /api/faq?locale=en|ne`
- **Language Settings (English & Nepali + AD/BS Dates)**: `GET /api/localization/translations?lang=en|ne`, `GET /api/localization/date-format`, `GET /api/localization/convert`, `POST /api/localization/preferences`
- **Accessibility & Dark/Light Mode**: `GET /api/preferences`, `PUT /api/preferences` (`theme: 'light'|'dark'|'system'`, `highContrast`, `largeText`, `fontScale`, `reduceMotion`, `screenReaderHints`)

---

## 7. Super-Admin Dashboard (`role: ADMIN`)
- **Manage All Users & Suspend / Reactivate Accounts**:
  - `GET /api/admin/platform/users?role=&status=&search=`
  - `PATCH /api/admin/platform/users/:id/suspension` (`{ suspend: true|false, reason }`)
  - `PUT /api/admin/users/:id/role` (`role: "1".."7"`)
- **Approve Hospitals, Blood Banks, NGOs & Organizations**:
  - Hospitals: `GET /api/hospitals/admin/pending`, `GET /api/hospitals/admin/:id`, `GET /api/hospitals/admin/:id/documents/:docId`, `PUT /api/hospitals/admin/:id/approve`, `PUT /api/hospitals/admin/:id/reject`
  - Blood Banks: `GET /api/blood-banks/admin/pending`, `GET /api/blood-banks/admin/:id`, `GET /api/blood-banks/admin/:id/documents/:docId`, `PUT /api/blood-banks/admin/:id/approve`, `PUT /api/blood-banks/admin/:id/reject`, `PUT /api/blood-banks/admin/:id/suspend`
  - NGOs: `GET /api/ngos/admin/pending`, `GET /api/ngos/admin/:id`, `GET /api/ngos/admin/:id/documents/:docId`, `PUT /api/ngos/admin/:id/verify`, `PUT /api/ngos/admin/:id/reject`
  - Organizations: `GET /api/organizations/admin/pending`, `GET /api/organizations/admin/:id`, `GET /api/organizations/admin/:id/documents/:docId`, `PUT /api/organizations/admin/:id/verify`, `PUT /api/organizations/admin/:id/reject`
- **Manage Blood Requests & Monitor Emergencies**:
  - All requests: `GET /api/blood-requests`, override status: `PATCH /api/admin/platform/blood-requests/:id/status`
  - Live emergency monitor (emergency requests + active broadcasts): `GET /api/admin/platform/emergencies`
- **Monitor Blood Inventory**:
  - `GET /api/admin/analytics/blood-inventory`, `GET /api/inventory/low-stock`, `GET /api/inventory/expiry-alerts`
- **Manage Complaints & Escalations**:
  - `GET /api/admin/platform/complaints`, `PATCH /api/admin/platform/complaints/:id`, `POST /api/admin/platform/complaints/:id/reply`, `POST /api/admin/platform/complaints/:id/escalate`, `GET /api/admin/platform/escalations`, `POST /api/admin/platform/escalations/:id/resolve`, `GET /api/admin/platform/feedback-summary`
- **Manage Campaigns & Events**:
  - `GET /api/admin/platform/campaigns`, `PUT /api/camps/:campId/approve`, `PUT /api/camps/:campId/status`
- **Platform Analytics & Exports**:
  - `GET /api/admin/stats`, `GET /api/admin/analytics/overview`, `GET /api/admin/analytics/donor-retention`, `GET /api/admin/analytics/request-fulfillment`, `GET /api/admin/analytics/export/csv`, `GET /api/admin/analytics/export/pdf`
- **Notification Templates & Platform Settings**:
  - `GET/POST /api/admin/platform/templates`, `PATCH/DELETE /api/admin/platform/templates/:id`
  - `GET/PUT /api/admin/platform/settings`
- **Audit Logs & System Health**:
  - `GET /api/admin/audit-logs`, `GET /api/admin/platform/health`
- **AI Demand Forecast Runner & AI Knowledge Admin**:
  - `POST /api/admin/platform/forecast/run`, `GET /api/forecasts`
  - `GET/POST/PUT/DELETE /api/admin/ai/knowledge/articles`, categories & context rules

---

## 8. Prioritized Standout Differentiators (Dedicated Interactive Workflows)
Highlight these prominently in the UI:
1. **Smart Donor Matching**: Interactive match ranking card for hospitals showing compatibility, distance, response history, and exact score breakdown (`GET /api/requests/:id/matches`, `GET /api/donor-matching/smart`, `POST /api/donor-matching/notify-matched`).
2. **Connected Blood Bank Network**: Cross-facility stock search map/table + 1-click inter-facility transfer request & status workflow (`GET /api/network/stock`, `POST/PATCH /api/hospital/transfers`, `POST/PATCH /api/bloodbank/transfers`).
3. **Emergency Blood Broadcast**: Urgent broadcast launcher with radius selector + real-time donor acceptance tracker + donor-side urgent broadcast alert banner (`POST /api/requests/:id/broadcast`, `GET /api/requests/:id/broadcast`, `GET /api/broadcasts/mine`, `PATCH /api/broadcasts/:id/respond`).
4. **AI Blood Demand Prediction**: 7/14/30-day demand vs shelf-supply shortage cards with explainable `basis` & confidence indicators (`GET /api/forecasts`, `GET /api/hospital/forecast`, `GET /api/bloodbank/forecast`, `POST /api/admin/platform/forecast/run`).
5. **Digital Donor Identity**: Tamper-evident QR donor card & public verification page (`GET /api/donor/id-card/:userId`, `GET /api/donor/signature/:userId`, `GET /api/donor/verify-signature`, `GET /api/certificates/verify/:code`).

---

## Flutter / Web Project Structure & Dependencies
If generating **Flutter**:
- State management: `flutter_riverpod` (or `provider`)
- Networking & Auth: `dio` / `http`, `shared_preferences`, `flutter_secure_storage`, `jwt_decoder`, `google_sign_in`
- UI & Utilities: `go_router`, `qr_flutter`, `mobile_scanner`, `fl_chart`, `url_launcher`, `intl`, `flutter_localizations`
- Suggested `lib/` modules: `core/api/`, `core/theme/`, `core/l10n/`, `features/auth/`, `features/shared/`, `features/patient_donor/`, `features/hospital/`, `features/blood_bank/`, `features/ngo/`, `features/organization/`, `features/admin/`.

If generating **React + TypeScript + Tailwind** (e.g., Google AI Studio web preview):
- Modules: `src/api/`, `src/types/`, `src/contexts/` (`AuthContext`, `PreferencesContext`, `I18nContext`), `src/components/shared/`, `src/pages/patient/`, `src/pages/hospital/`, `src/pages/bloodbank/`, `src/pages/ngo/`, `src/pages/organization/`, `src/pages/admin/`.
- Include full forms, loading/empty/error states, role-based navigation, CSV/PDF download links, QR code rendering/verification views, and dark/light + Nepali/English + accessibility support.
