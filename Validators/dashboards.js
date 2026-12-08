const Joi = require('joi');

/**
 * Request schemas for the dashboard routers (patient, support, hospital,
 * blood bank, NGO, organization, admin operations, differentiators).
 *
 * Unknown keys are stripped by Middleware/validate.js, so a client cannot smuggle
 * extra columns into a write.
 */

const BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];
const COMPONENTS = ['WHOLE_BLOOD', 'RBC', 'PLATELETS', 'PLASMA'];

const id = Joi.number().integer().min(1);
const bloodGroup = Joi.string().valid(...BLOOD_GROUPS).uppercase();
const component = Joi.string().valid(...COMPONENTS).uppercase();
const isoDate = Joi.date().iso();
const phone = Joi.string().trim().pattern(/^[0-9+\-\s()]{7,30}$/).messages({
  'string.pattern.base': 'Enter a valid phone number.',
});
const locale = Joi.string().valid('en', 'ne');

/** Shared paging query. */
const pagingQuery = Joi.object({
  limit: Joi.number().integer().min(1).max(200),
  offset: Joi.number().integer().min(0),
  status: Joi.string().trim().max(30),
  from: isoDate,
  to: isoDate,
  sort: Joi.string().trim().max(20),
});

const idParam = Joi.object({ id: id.required() });

// ----------------------------------------------------------- patient --------

const favoriteBody = Joi.object({
  hospitalId: id.required(),
  notifyOnShortage: Joi.boolean().default(true),
});

const emergencyContactBody = Joi.object({
  fullName: Joi.string().trim().min(2).max(200).required(),
  relation: Joi.string().trim().max(60).allow('', null),
  phone: phone.required(),
  isPrimary: Joi.boolean().default(false),
});

const emergencyContactUpdate = emergencyContactBody
  .fork(['fullName', 'phone'], (schema) => schema.optional())
  .min(1);

const appointmentBody = Joi.object({
  hospitalId: id,
  bloodBankId: id,
  campId: id,
  scheduledAt: Joi.date().iso().greater('now').required().messages({
    'date.greater': 'Pick a time in the future.',
  }),
  slotLabel: Joi.string().trim().max(40),
  notes: Joi.string().trim().max(500).allow('', null),
}).or('hospitalId', 'bloodBankId', 'campId').messages({
  'object.missing': 'Provide a hospital, a blood bank or a camp.',
});

const appointmentUpdate = Joi.object({
  scheduledAt: Joi.date().iso().greater('now'),
  slotLabel: Joi.string().trim().max(40),
  notes: Joi.string().trim().max(500).allow('', null),
  cancelReason: Joi.string().trim().max(300).allow('', null),
}).min(1);

const hospitalAppointmentStatus = Joi.object({
  action: Joi.string().valid('CONFIRM', 'COMPLETE', 'NO_SHOW', 'CANCEL').required(),
  note: Joi.string().trim().max(300).allow('', null),
});

const privacyBody = Joi.object({
  shareLocation: Joi.boolean(),
  searchableByHospitals: Joi.boolean(),
  allowEmergencyBroadcast: Joi.boolean(),
  showInLeaderboard: Joi.boolean(),
}).min(1);

// ----------------------------------------------------------- support --------

const ticketBody = Joi.object({
  category: Joi.string().valid('ACCOUNT', 'DONATION', 'REQUEST', 'APP', 'CERTIFICATE', 'COMPLAINT', 'OTHER').default('OTHER'),
  subject: Joi.string().trim().min(4).max(200).required(),
  description: Joi.string().trim().min(10).max(5000).required(),
  priority: Joi.string().valid('LOW', 'NORMAL', 'HIGH', 'URGENT').default('NORMAL'),
});

const ticketMessageBody = Joi.object({
  body: Joi.string().trim().min(1).max(5000).required(),
});

const ticketStatusBody = Joi.object({
  status: Joi.string().valid('OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED').required(),
  assignedTo: id,
});

const feedbackBody = Joi.object({
  rating: Joi.number().integer().min(1).max(5).required(),
  comment: Joi.string().trim().max(2000).allow('', null),
  screen: Joi.string().trim().max(100).allow('', null),
});

const faqQuery = Joi.object({
  locale: locale.default('en'),
  category: Joi.string().trim().max(50),
});

// ---------------------------------------------------------- hospital --------

const branchBody = Joi.object({
  name: Joi.string().trim().min(2).max(200).required(),
  street: Joi.string().trim().max(300).allow('', null),
  district: Joi.string().trim().max(100).allow('', null),
  latitude: Joi.number().min(-90).max(90),
  longitude: Joi.number().min(-180).max(180),
  phone,
  openingHours: Joi.string().trim().max(200).allow('', null),
  isPrimary: Joi.boolean().default(false),
});

const branchUpdate = branchBody.fork(['name'], (s) => s.optional()).min(1);

const staffBody = Joi.object({
  userId: id.required(),
  branchId: id,
  staffRole: Joi.string().valid('ADMIN', 'MANAGER', 'NURSE', 'TECHNICIAN', 'VIEWER').default('VIEWER'),
  permissions: Joi.array().items(Joi.string().trim().max(50)).default([]),
});

const staffInviteBody = Joi.object({
  email: Joi.string().trim().email().required(),
  staffRole: Joi.string().valid('ADMIN', 'MANAGER', 'NURSE', 'TECHNICIAN', 'VIEWER').default('VIEWER'),
  permissions: Joi.array().items(Joi.string().trim().max(50)).default([]),
});

const staffUpdate = Joi.object({
  staffRole: Joi.string().valid('ADMIN', 'MANAGER', 'NURSE', 'TECHNICIAN', 'VIEWER'),
  branchId: id.allow(null),
  permissions: Joi.array().items(Joi.string().trim().max(50)),
  isActive: Joi.boolean(),
}).min(1);

const transferBody = Joi.object({
  toType: Joi.string().valid('HOSPITAL', 'BLOOD_BANK').required(),
  toId: id.required(),
  bloodGroup: bloodGroup.required(),
  component: component.default('WHOLE_BLOOD'),
  units: Joi.number().integer().min(1).max(100).required(),
  note: Joi.string().trim().max(500).allow('', null),
});

const transferDecision = Joi.object({
  action: Joi.string().valid('APPROVE', 'REJECT', 'DISPATCH', 'RECEIVE', 'CANCEL').required(),
  reason: Joi.string().trim().max(300).allow('', null),
});

const inventoryIntakeBody = Joi.object({
  bloodGroup: bloodGroup.required(),
  component: component.default('WHOLE_BLOOD'),
  units: Joi.number().integer().min(0).max(10000).required(),
  expiryDate: isoDate,
  mode: Joi.string().valid('ADD', 'SET').default('ADD'),
});

const parBody = Joi.object({
  bloodGroup: bloodGroup.required(),
  component: component.default('WHOLE_BLOOD'),
  minUnits: Joi.number().integer().min(0).max(1000).required(),
  targetUnits: Joi.number().integer().min(0).max(1000).default(0),
});

// -------------------------------------------------------- blood bank --------

const unitBody = Joi.object({
  bloodGroup: bloodGroup.required(),
  component: component.default('WHOLE_BLOOD'),
  volumeMl: Joi.number().integer().min(50).max(1000),
  collectionDate: isoDate,
  expiryDate: isoDate,
  storageLocation: Joi.string().trim().max(100).allow('', null),
  donorUserId: id,
  screening: Joi.object({
    hiv: Joi.string().valid('NEGATIVE', 'POSITIVE', 'PENDING'),
    hepatitisB: Joi.string().valid('NEGATIVE', 'POSITIVE', 'PENDING'),
    hepatitisC: Joi.string().valid('NEGATIVE', 'POSITIVE', 'PENDING'),
    syphilis: Joi.string().valid('NEGATIVE', 'POSITIVE', 'PENDING'),
    malaria: Joi.string().valid('NEGATIVE', 'POSITIVE', 'PENDING'),
  }),
});

const unitStatusBody = Joi.object({
  status: Joi.string()
    .valid('QUARANTINED', 'TESTING', 'AVAILABLE', 'RESERVED', 'CROSSMATCHED', 'ISSUED', 'TRANSFERRED', 'EXPIRED', 'DISCARDED')
    .required(),
  reason: Joi.string().trim().max(300).allow('', null),
  requestId: id,
});

const crossmatchBody = Joi.object({
  unitId: id.required(),
  requestId: id,
  patientReference: Joi.string().trim().max(100),
  method: Joi.string().valid('IMMEDIATE_SPIN', 'AHG', 'GEL').default('IMMEDIATE_SPIN'),
  majorResult: Joi.string().valid('POSITIVE', 'NEGATIVE').default('NEGATIVE'),
  minorResult: Joi.string().valid('POSITIVE', 'NEGATIVE').default('NEGATIVE'),
  compatibility: Joi.string().valid('COMPATIBLE', 'INCOMPATIBLE', 'INCONCLUSIVE').default('COMPATIBLE'),
  note: Joi.string().trim().max(500).allow('', null),
});

const temperatureBody = Joi.object({
  storageUnitLabel: Joi.string().trim().min(1).max(100).required(),
  component: component.default('WHOLE_BLOOD'),
  temperatureC: Joi.number().min(-60).max(60).required(),
  humidity: Joi.number().min(0).max(100),
  notes: Joi.string().trim().max(500).allow('', null),
});

const reservationBody = Joi.object({
  requestId: id,
  bloodGroup: bloodGroup.required(),
  component: component.default('WHOLE_BLOOD'),
  units: Joi.number().integer().min(1).max(50).required(),
  expiresInHours: Joi.number().integer().min(1).max(168).default(24),
});

const reservationDecision = Joi.object({
  action: Joi.string().valid('CONFIRM', 'RELEASE').required(),
  reason: Joi.string().trim().max(300).allow('', null),
});

// --------------------------------------------------------------- NGO --------

const volunteerBody = Joi.object({
  userId: id.required(),
  role: Joi.string().trim().max(40).default('VOLUNTEER'),
});

const attendanceBody = Joi.object({
  userId: id.required(),
  method: Joi.string().valid('QR', 'MANUAL').default('MANUAL'),
  registrationId: id,
});

const targetBody = Joi.object({
  targetDonors: Joi.number().integer().min(0).max(100000).required(),
  targetUnits: Joi.number().integer().min(0).max(100000).required(),
});

const partnerBody = Joi.object({
  partnerType: Joi.string().valid('HOSPITAL', 'BLOOD_BANK', 'NGO', 'ORGANIZATION').required(),
  partnerId: id.required(),
  note: Joi.string().trim().max(300).allow('', null),
});

// ------------------------------------------------------ organization --------

const memberBody = Joi.object({
  userId: id,
  employeeCode: Joi.string().trim().max(60).allow('', null),
  department: Joi.string().trim().max(100).allow('', null),
}).or('userId', 'employeeCode').messages({
  'object.missing': 'Provide a user id or an employee code.',
});

const membersBulkBody = Joi.object({
  members: Joi.array()
    .items(
      Joi.object({
        userId: id,
        employeeCode: Joi.string().trim().max(60).allow('', null),
        department: Joi.string().trim().max(100).allow('', null),
        email: Joi.string().trim().email(),
      })
    )
    .min(1)
    .max(500)
    .required(),
});

const campaignBody = Joi.object({
  title: Joi.string().trim().min(3).max(200).required(),
  description: Joi.string().trim().max(2000).allow('', null),
  campId: id,
  startsAt: isoDate,
  endsAt: isoDate,
  targetParticipants: Joi.number().integer().min(0).max(100000).default(0),
});

const campaignUpdate = Joi.object({
  title: Joi.string().trim().min(3).max(200),
  description: Joi.string().trim().max(2000).allow('', null),
  startsAt: isoDate,
  endsAt: isoDate,
  targetParticipants: Joi.number().integer().min(0).max(100000),
  status: Joi.string().valid('DRAFT', 'ACTIVE', 'COMPLETED', 'CANCELLED'),
}).min(1);

const participationBody = Joi.object({
  memberIds: Joi.array().items(id).min(1).max(500).required(),
  status: Joi.string().valid('INVITED', 'REGISTERED', 'DONATED', 'NO_SHOW').default('INVITED'),
});

const announcementBody = Joi.object({
  title: Joi.string().trim().min(3).max(200).required(),
  body: Joi.string().trim().min(5).max(5000).required(),
  audience: Joi.string().valid('ALL', 'MEMBERS', 'DONORS').default('ALL'),
});

// ------------------------------------------------------------ platform ------

const templateBody = Joi.object({
  templateKey: Joi.string().trim().pattern(/^[a-z0-9._-]+$/).max(80).required(),
  channel: Joi.string().valid('IN_APP', 'EMAIL', 'PUSH', 'SMS').default('IN_APP'),
  locale: locale.default('en'),
  subject: Joi.string().trim().max(200).allow('', null),
  body: Joi.string().trim().min(1).max(5000).required(),
  isActive: Joi.boolean().default(true),
});

const templateUpdate = Joi.object({
  subject: Joi.string().trim().max(200).allow('', null),
  body: Joi.string().trim().min(1).max(5000),
  isActive: Joi.boolean(),
}).min(1);

const settingBody = Joi.object({
  settingKey: Joi.string().trim().max(80).required(),
  value: Joi.any().required(),
});

const escalateBody = Joi.object({
  reason: Joi.string().trim().min(5).max(300).required(),
});

const userAdminQuery = Joi.object({
  limit: Joi.number().integer().min(1).max(200),
  offset: Joi.number().integer().min(0),
  role: Joi.string().valid('ADMIN', 'CUSTOMER', 'HOSPITAL', 'NGO', 'BLOOD_BANK', 'ORGANIZATION', 'BUSINESS'),
  status: Joi.string().valid('ACTIVE', 'SUSPENDED', 'INACTIVE'),
  search: Joi.string().trim().max(100),
});

const suspendBody = Joi.object({
  suspend: Joi.boolean().required(),
  reason: Joi.string().trim().max(500).allow('', null),
});

// ------------------------------------------------------ differentiators ------

const broadcastBody = Joi.object({
  radiusKm: Joi.number().integer().min(1).max(200),
  wave: Joi.number().integer().min(1).max(5),
});

const broadcastResponse = Joi.object({
  response: Joi.string().valid('ACCEPTED', 'DECLINED').required(),
});

const forecastRunBody = Joi.object({
  horizonDays: Joi.number().integer().valid(7, 14, 30).default(7),
  district: Joi.string().trim().max(100),
});

const forecastQuery = Joi.object({
  horizonDays: Joi.number().integer().valid(7, 14, 30).default(7),
  district: Joi.string().trim().max(100),
  bloodGroup: bloodGroup,
});

const nearbyQuery = Joi.object({
  latitude: Joi.number().min(-90).max(90).required(),
  longitude: Joi.number().min(-180).max(180).required(),
  radiusKm: Joi.number().integer().min(1).max(200).default(25),
  limit: Joi.number().integer().min(1).max(50).default(20),
});

const networkQuery = Joi.object({
  bloodGroup: bloodGroup.required(),
  component: component.default('WHOLE_BLOOD'),
  latitude: Joi.number().min(-90).max(90),
  longitude: Joi.number().min(-180).max(180),
  radiusKm: Joi.number().integer().min(1).max(500).default(100),
  surplusOnly: Joi.boolean().default(true),
});

// ------------------------------------------------ gap-fill schemas ----------

const hospitalIssueBody = Joi.object({
  requestId: id,
  bloodGroup: bloodGroup.required(),
  component: component.default('WHOLE_BLOOD'),
  units: Joi.number().integer().min(1).max(50).required(),
  patientName: Joi.string().trim().min(2).max(200).required(),
  ward: Joi.string().trim().max(100).allow('', null),
  issuedTo: Joi.string().trim().max(200).allow('', null),
  crossmatchRef: Joi.string().trim().max(100).allow('', null),
  notes: Joi.string().trim().max(500).allow('', null),
});

const hospitalCollectionBody = Joi.object({
  donorUserId: id,
  bloodGroup: bloodGroup.required(),
  component: component.default('WHOLE_BLOOD'),
  units: Joi.number().integer().min(1).max(10).default(1),
  addToInventory: Joi.boolean().default(true),
  expiryDate: isoDate,
  notes: Joi.string().trim().max(500).allow('', null),
});

const hospitalRequestUpdate = Joi.object({
  status: Joi.string().valid(
    'PENDING', 'UNDER_REVIEW', 'APPROVED', 'REJECTED', 'CANCELLED', 'EXPIRED',
    'SEARCHING_INVENTORY', 'SEARCHING_DONORS', 'DONOR_FOUND',
    'DONATION_SCHEDULED', 'DONATION_COMPLETED', 'BLOOD_RESERVED',
    'IN_TRANSIT', 'DELIVERED', 'COMPLETED'
  ).required(),
  note: Joi.string().trim().max(300).allow('', null),
});

const bbIssueBody = Joi.object({
  unitId: id.required(),
  requestId: id,
  hospitalId: id,
  recipientName: Joi.string().trim().max(200).allow('', null),
  dispatchMethod: Joi.string().valid('PICKUP', 'COURIER', 'AMBULANCE', 'INTERNAL').default('COURIER'),
  driverName: Joi.string().trim().max(200).allow('', null),
  driverPhone: phone.allow('', null),
  vehicleNumber: Joi.string().trim().max(50).allow('', null),
  notes: Joi.string().trim().max(500).allow('', null),
});

const donorScreeningBody = Joi.object({
  healthScreeningStatus: Joi.string().valid('PENDING', 'CLEARED', 'DEFERRED', 'EXPIRED').required(),
  deferralReason: Joi.string().trim().max(500).allow('', null),
  deferralUntil: isoDate.allow(null),
});

const ngoFinanceBody = Joi.object({
  campId: id,
  entryType: Joi.string().valid('INCOME', 'EXPENSE').required(),
  category: Joi.string().trim().min(2).max(80).required(),
  amount: Joi.number().positive().max(100000000).required(),
  currency: Joi.string().trim().max(10).default('NPR'),
  sourceOrPayee: Joi.string().trim().max(200).allow('', null),
  description: Joi.string().trim().max(500).allow('', null),
  entryDate: isoDate,
});

const volunteerUpdateBody = Joi.object({
  role: Joi.string().trim().max(40),
  hoursLogged: Joi.number().min(0).max(500),
  status: Joi.string().valid('INVITED', 'ACTIVE', 'REMOVED'),
}).min(1);

const campUpdateBody = Joi.object({
  title: Joi.string().trim().min(3).max(200),
  description: Joi.string().trim().max(2000).allow('', null),
  bannerUrl: Joi.string().max(1000).allow('', null),
  campDate: isoDate,
  startTime: Joi.string().trim().max(10),
  endTime: Joi.string().trim().max(10),
  venue: Joi.string().trim().max(300),
  capacity: Joi.number().integer().min(1).max(5000),
  status: Joi.string().valid('DRAFT', 'PUBLISHED', 'ONGOING', 'COMPLETED', 'CANCELLED'),
}).min(1);

const campNotifyBody = Joi.object({
  title: Joi.string().trim().min(3).max(200).required(),
  body: Joi.string().trim().min(3).max(2000).required(),
  audience: Joi.string().valid('ALL', 'REGISTRANTS', 'VOLUNTEERS').default('ALL'),
});

module.exports = {
  BLOOD_GROUPS,
  COMPONENTS,
  pagingQuery,
  idParam,
  favoriteBody,
  emergencyContactBody,
  emergencyContactUpdate,
  appointmentBody,
  appointmentUpdate,
  hospitalAppointmentStatus,
  privacyBody,
  ticketBody,
  ticketMessageBody,
  ticketStatusBody,
  feedbackBody,
  faqQuery,
  branchBody,
  branchUpdate,
  staffBody,
  staffInviteBody,
  staffUpdate,
  transferBody,
  transferDecision,
  inventoryIntakeBody,
  parBody,
  unitBody,
  unitStatusBody,
  crossmatchBody,
  temperatureBody,
  reservationBody,
  reservationDecision,
  volunteerBody,
  attendanceBody,
  targetBody,
  partnerBody,
  memberBody,
  membersBulkBody,
  campaignBody,
  campaignUpdate,
  participationBody,
  announcementBody,
  templateBody,
  templateUpdate,
  settingBody,
  escalateBody,
  userAdminQuery,
  suspendBody,
  broadcastBody,
  broadcastResponse,
  forecastRunBody,
  forecastQuery,
  nearbyQuery,
  networkQuery,
  hospitalIssueBody,
  hospitalCollectionBody,
  hospitalRequestUpdate,
  bbIssueBody,
  donorScreeningBody,
  ngoFinanceBody,
  volunteerUpdateBody,
  campUpdateBody,
  campNotifyBody,
};
