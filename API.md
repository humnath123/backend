# eBlood Backend API

Base URL (Render): `https://backend-9x7p.onrender.com`
All protected routes require `Authorization: Bearer <token>`.
Responses use `{ status, code, data, message }`. Dates are ISO 8601 (UTC). Nepal local time is UTC+05:45.
Customer identity always comes from the JWT, never from a client-sent user id.

## Auth
| Method | Path | Body | Notes |
|---|---|---|---|
| POST | `/api/auth/register-customer` | fullName, email, password, phone, dateOfBirth, gender, bloodGroup, district, address | 201 |
| POST | `/api/auth/register-hospital` | see below | 201, status PENDING |
| POST | `/api/auth/login` | email, password | returns data.token, data.user |
| POST | `/api/auth/password-reset-request` | email | |

### Hospital registration body
name, type (Government|Private|Community|Teaching), licence_number, issuing_authority, licence_expiry (AD), pan (9 digits), official_email, phone, emergency_phone, website, password, contact_person_name, contact_person_position, contact_person_mobile, province_id, district_id, municipality_id, ward, street, latitude, longitude, has_blood_bank, open_24_hours, ambulance_available, documents:[{docType:'licence'|'pan', fileName, dataBase64}].
Errors: 400 with `fieldErrors`. New hospitals are PENDING and cannot log in (403) until approved.

## Locations (Nepal)
| GET | `/api/locations/provinces` | 7 provinces |
| GET | `/api/locations/provinces/:id/districts` | 77 districts total |
| GET | `/api/locations/districts/:id/municipalities` | includes ward_count (753 total, 6743 wards) |

Source: sagautam5/local-states-nepal (verified 7/77/753/6743).

## Dashboard routes

123 endpoints across eight routers. All are authenticated unless noted; role guard is shown per router.

| Mount | Router | Role guard | What it covers |
|---|---|---|---|
| `/api/customer/*`, `/api/support/*`, `/api/feedback`, `/api/faq`, `/api/network/*`, `/api/requests/:id/matches`, `/api/broadcasts/*` | [patient.js](routes/patient.js), [support.js](routes/support.js), [differentiators.js](routes/differentiators.js) | any signed-in user (except `/api/faq`) | saved hospitals, emergency contacts, appointments, privacy, activity, donor responses, nearby centres, eligibility, support tickets, feedback, FAQ, scored matching, network stock, broadcasts, signed donor identity |
| `/api/hospital/*` | [hospital.js](routes/hospital.js) | `HOSPITAL`, `ADMIN` | profile, analytics, branches, staff + permissions + invites, appointment queue, transfers, stock alerts, par levels, CSV/JSON reports, scoped audit logs |
| `/api/bloodbank/*` | [bloodbank.js](routes/bloodbank.js) | `BLOOD_BANK`, `ADMIN` | units + barcode/QR, status machine, expiring units, component summary, cold chain, crossmatch, reservations, hospital supply requests, transfers, audit trail, shortage forecast |
| `/api/ngo/*` | [ngo.js](routes/ngo.js) | `NGO`, `ADMIN` | camps, volunteers, attendance, targets and progress, partnerships, analytics, CSV report, financial transparency |
| `/api/organization/*` | [organization.js](routes/organization.js) | `ORGANIZATION`, `ADMIN` | members + bulk import, campaigns, participation, performance, impact/CSR report, bulk invitations, announcements |
| `/api/admin/platform/*` | [adminPlatform.js](routes/adminPlatform.js) | `ADMIN` | accounts + suspension, notification templates, settings, complaints queue + escalations, system health, feedback summary, forecast run |

### Conventions

- Paged endpoints answer `{ status, code, data: { items: [...], pagination: { limit, offset, total, hasMore } }, message }`.
- Ownership is always resolved from the JWT. Admin may target a tenant with `?hospitalId=`, `?bloodBankId=`, `?ngoId=` or `?organizationId=`.
- Hospital staff permissions: the owner has `*`; `hospital_staff.permissions` holds strings such as `staff.manage`, `branches.manage`, `transfers.manage`, `inventory.manage`, `appointments.manage`, `profile.manage`.
- Blood unit status follows a fixed matrix; an illegal transition answers 409 with `data.allowedTransitions`.
- Reports accept `?format=csv` (default) or `?format=json`.

### Migrations required by these routes

Run in this order against the target database. Every file is additive and idempotent.

```bash
node scripts/migrate-foundation.js
node migrate.js 20261203001_badges_gamification.sql
node migrate.js 20261203002_ai_knowledge_base.sql
node migrate.js 20261203003_admin_features.sql
node migrate.js 20261203004_admin_otp_2fa.sql
node migrate.js 20261203005_certificate_enhancements.sql
node migrate.js 20261204001_patient_donor.sql
node migrate.js 20261204002_hospital_ops.sql
node migrate.js 20261204003_bloodbank_units.sql
node migrate.js 20261204004_ngo_org_platform.sql
node migrate.js 20261208001_hospital_par_targets.sql
node migrate.js 20261208002_cold_chain_notes.sql
node migrate.js 20261208003_user_photo_url_text.sql
node migrate.js 20261208004_production_dashboard_schema_compat.sql
node migrate.js 20261208005_certify_donation_records.sql
```

### Legacy note on inventory

`blood_inventory` is blood-bank scoped (`blood_bank_id`, `group_name`, `component_type` with values `Whole Blood|PRBC|Platelets|FFP`). Hospitals hold stock in `hospital_inventory` (API components `WHOLE_BLOOD|RBC|PLATELETS|PLASMA`), and individual blood bank units live in `blood_units`. A blood bank keeps one `AGGREGATE` row per group and component in `blood_inventory` in sync so older endpoints keep returning correct numbers.

## Customer
| GET | `/api/customer/me` | profile + totalDonations, lastDonationDate, nextEligibleDate |
| PATCH | `/api/customer/availability` | { available: bool } |
| GET | `/api/camps` | camps with isJoined |
| POST | `/api/camps` | HOSPITAL/NGO/ADMIN (NGO must be VERIFIED) |
| POST | `/api/camps/:id/join` | 409 dup, 400 past |
| DELETE | `/api/camps/:id/join` | |
| GET | `/api/donations` | history |
| POST | `/api/donations` | schedule/offer |
| GET | `/api/rewards` | earned/claimed flags |
| POST | `/api/rewards/:id/claim` | 403 not earned, 409 claimed |
| GET | `/api/notifications` | |
| PUT | `/api/notifications/:id/read` | |

## Blood requests
| POST | `/api/blood-requests` | create |
| GET | `/api/blood-requests` | list |
| GET | `/api/blood-requests/:id` | |
| PUT | `/api/blood-requests/:id/accept` | |
| PUT | `/api/blood-requests/:id/reject` | { reason } |
| PUT | `/api/blood-requests/:id/cancel` | |
| GET | `/api/blood-requests/user/my-requests` | |

## NGO
| POST | `/api/ngos/register` | UNVERIFIED, can login, cannot publish until VERIFIED |
| POST | `/api/ngos/:id/resubmit` | rejected only |
| GET | `/api/ngos/admin/pending` | ADMIN |
| GET | `/api/ngos/admin/:id` | ADMIN, with documents |
| GET | `/api/ngos/admin/:id/documents/:docId` | ADMIN only |
| PUT | `/api/ngos/admin/:id/verify` | ADMIN |
| PUT | `/api/ngos/admin/:id/reject` | ADMIN, { reason } |

NGO body: name, dao_registration_number, registration_district_id, registration_date, registration_calendar (AD|BS), last_renewal_date, pan, swc_affiliation_number, official_email, phone, website, description, contact_person_name, contact_person_position, contact_person_mobile, province_id, district_id, municipality_id, ward, street, organizes_camps, provides_transport, volunteers, vehicles, working_districts, documents[].

## Blood Bank
| POST | `/api/blood-banks/register` | PENDING, cannot login until APPROVED |
| POST | `/api/blood-banks/:id/resubmit` | rejected/suspended |
| GET | `/api/blood-banks/admin/pending` | ADMIN |
| GET | `/api/blood-banks/admin/:id` | ADMIN |
| GET | `/api/blood-banks/admin/:id/documents/:docId` | ADMIN only |
| PUT | `/api/blood-banks/admin/:id/approve` | ADMIN |
| PUT | `/api/blood-banks/admin/:id/reject` | ADMIN, { reason } |
| PUT | `/api/blood-banks/admin/:id/suspend` | ADMIN |

Blood bank body: name, operator_type (Government|Hospital-based|Red Cross|Private|Community), parent_organization, licence_number, issuing_authority, licence_expiry, pan, official_email, phone, emergency_phone, password, incharge_name, incharge_position, incharge_qualification, incharge_registration_number, incharge_mobile, province_id, district_id, municipality_id, ward, street, latitude, longitude, open_24_hours, opening_hours, components, storage_capacity, delivery_available, documents[{docType:'licence'|'pan_or_authorization'}].

## Stock (approved blood bank owner/admin)
| GET | `/api/blood-banks/:id/stock` | excludes expired, shows available = units - reserved |
| POST | `/api/blood-banks/:id/stock` | { blood_group, component, units, collection_date, expiry_date } starts empty |
| POST | `/api/blood-banks/:id/reserve` | { blood_group, component, units } transaction, 409 if insufficient, no double booking |

## AI (assistant + persistent chat history)
Tables: `ai_conversations(conversation_id, user_id -> users ON DELETE CASCADE, title, is_archived, created_at, updated_at)` and
`ai_messages(message_id, conversation_id -> ai_conversations ON DELETE CASCADE, sender USER|AI, message_content, message_status SUCCESS|FAILED, model_name, created_at)`.
Run the migration once: `npm run migrate:ai`. The owner is always `req.user.id` from the JWT, never a client-sent user id.

Public, nothing stored:
| GET | `/api/ai/tip` | home tip card |
| GET | `/api/ai/suggested-questions` | |
| POST | `/api/ai/chat` | legacy { question, language? } or { messages, language? } -> data.reply (unchanged, no token needed) |

Customer chat history (Bearer token required on every route below):
| POST | `/api/ai/chat` | { message, conversationId?, language?, retry? } -> data.conversationId, data.userMessage, data.assistantMessage, data.title |
| POST | `/api/ai/conversations` | { title? } -> 201 data.conversation |
| GET | `/api/ai/conversations` | ?limit=50&offset=0&includeArchived=false -> data.conversations[] (conversationId, title, created/updated, messageCount, lastMessage) latest activity first |
| GET | `/api/ai/conversations/:conversationId` | ?limit=50&before=messageId -> data.conversation + data.messages[] chronological + data.pagination{limit,before,total,hasMore} |
| PATCH | `/api/ai/conversations/:conversationId` | { title } rename, or { isArchived } archive/restore |
| DELETE | `/api/ai/conversations/:conversationId` | deletes the conversation; its messages go with it (cascade) |
| DELETE | `/api/ai/conversations` | clears the caller's whole history -> data.deletedConversations, data.deletedMessages |

Chat turn rules: the user message is stored before NVIDIA is called, so an upstream outage never loses it. The answer is stored with message_status=SUCCESS and model_name. A failed call stores an empty FAILED marker (never fabricated answer text) and returns data.conversationId + data.userMessage + retryable=true; FAILED markers are never sent back to the model as context. To retry, send { conversationId, retry: true } (or the same message again): the unanswered question is reused instead of duplicated.
Context sent upstream: the last AI_CHAT_CONTEXT_MESSAGES (20) successful messages of that conversation only, capped at AI_CHAT_CONTEXT_CHARS (12000) characters.
Statuses: 200 ok, 201 created, 400 validation / empty message / invalid id / bad pagination, 401 missing or invalid JWT, 403 conversation owned by another user, 404 unknown conversation, 429 rate limited (20 chat calls per minute per user by default), 502 NVIDIA error, 503 AI not configured, 504 NVIDIA timeout. Validation failures also return `fieldErrors`.

## Forgot Password (all account types)
| POST | `/api/auth/forgot-password` | { email } -> generic response, 6-digit code (crypto.randomInt), 10 min, one-time, 5 attempts, 60s resend, per-email+IP limit |
| POST | `/api/auth/verify-reset-code` | { email, code } -> data.resetToken (10 min, one-time) |
| POST | `/api/auth/reset-password` | { resetToken, newPassword } -> bcrypt, token_version++ invalidates old sessions, confirmation email |

## Organization (role ORGANIZATION)
| POST | `/api/organizations/register` | UNVERIFIED, can login, cannot publish until VERIFIED |
| POST | `/api/organizations/:id/resubmit` | rejected only |
| GET | `/api/organizations/admin/pending` | ADMIN |
| GET | `/api/organizations/admin/:id` | ADMIN, with documents |
| GET | `/api/organizations/admin/:id/documents/:docId` | ADMIN only |
| PUT | `/api/organizations/admin/:id/verify` | ADMIN, requires a document |
| PUT | `/api/organizations/admin/:id/reject` | ADMIN, { reason } |

Organization body: name, type (College|School|Company|Youth Club|Community Group|Other), registration_number, issuing_office, pan, description, official_email, phone, website, contact_person_name, contact_person_position, contact_person_mobile, province_id, district_id, municipality_id, ward, street, documents[{docType:'registration_certificate'}].

## Email (section 1)
Provider: HTTPS API (Brevo) if `BREVO_API_KEY` set, else SMTP fallback. Queue + retries (5, backoff), daily limit `EMAIL_DAILY_LIMIT` (default 300), delivery log, templates, unsubscribe for non-essential mail. Worker runs every 15s (note: free servers sleep, delaying jobs).
| POST | `/api/email/unsubscribe` | { email } |
| GET | `/api/email/logs` | ADMIN, delivery log |
| GET | `/api/email/status` | ADMIN, queue counts + sentToday/limit |

## Blood availability (section 3)
| GET | `/api/blood-availability` | ?blood_group=&component=&district_id=&lat=&lon= -> approved banks, real unexpired available units, lastUpdate, distanceKm |
| POST | `/api/blood-availability/notify` | { blood_group, component, district_id } -> alert; email+notification sent when matching stock is added |

## Maps & transport (section 4)
Statuses: ASSIGNED, PICKED_UP, ON_THE_WAY, DELIVERED, FAILED. Live location only while active, visible only to involved users (creator, driver, owning blood bank, admin). ETA is an estimate; delay alert fires once when ETA passes.
| POST | `/api/deliveries` | assign driver + coords + eta -> delivery_code |
| GET | `/api/deliveries/:id` | involved only |
| PUT | `/api/deliveries/:id/status` | { status } |
| POST | `/api/deliveries/:id/location` | { lat, lng } active only |
| GET | `/api/deliveries/:id/location` | latest live point or null |
| POST | `/api/deliveries/:id/temperature` | { value } appends log |

## Business promo codes (section 5)
Role BUSINESS (7). Businesses are admin-approved; only approved businesses can log in and submit offers.
| POST | `/api/businesses/register` | PENDING, login blocked until approved |
| GET | `/api/businesses/admin/pending` | ADMIN |
| PUT | `/api/businesses/admin/:id/approve` \| `/reject` | ADMIN, reject needs { reason } |
| POST | `/api/offers` | BUSINESS, offer for admin approval |
| GET | `/api/offers/mine` | BUSINESS |
| PUT | `/api/offers/:id/approve` \| `/reject` | ADMIN |
| GET | `/api/promo-codes/mine` | donor's codes |
| POST | `/api/promo-codes/:code/redeem` | BUSINESS, once only (409 reuse) |
| GET | `/api/offers/:id/redemptions` | BUSINESS, counts only (no donor data) |
| POST | `/api/donations/:id/confirm` | HOSPITAL/BLOOD_BANK/ADMIN, completes donation + issues a unique code |

## After donation (section 6)
| POST | `/api/donations/:id/result` | HOSPITAL/BLOOD_BANK/ADMIN, { summary, abnormal } -> private PDF, email login link, history/next-eligible, rewards+code; abnormal handled privately |

## Certificates (section 7)
Auto-issued after a confirmed donation result: registered name, date, unique number, QR, signatures (Surav, Humanth, Prashant). Emailed once.
| GET | `/api/certificates/user/:userId` | own or admin |
| POST | `/api/certificates/generate` | HOSPITAL/BLOOD_BANK/ADMIN, { donationId, donorId } |
| GET | `/api/certificates/:id` | download/metadata (410 if revoked) |
| POST | `/api/certificates/:id/revoke` | ADMIN |
| POST | `/api/certificates/:id/reissue` | ADMIN/HOSPITAL/BLOOD_BANK, resend email |

## Migrations (safe, idempotent)
`node scripts/migrate.js`, `migrate-locations.js`, `seed-locations.js`, `migrate-hospitals.js`, `migrate-ngo-bloodbank.js`, `migrate-auth-org.js`.
Seed locations verifies totals 7/77/753/6743.