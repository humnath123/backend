const express = require('express');
const request = require('supertest');
const Organization = require('../Models/organizations');
const User = require('../Models/users');
const Role = require('../Models/roles');
const { createOrganizationAccount } = require('../services/organizationAccounts');
const authRouter = require('../routes/auth');

jest.mock('../Models/organizations', () => ({
  findByEmail: jest.fn(),
  findByRegistrationNumber: jest.fn()
}));
jest.mock('../Models/users', () => ({
  findByEmail: jest.fn()
}));
jest.mock('../Models/roles', () => ({
  findByName: jest.fn()
}));
jest.mock('../services/organizationAccounts', () => ({
  createOrganizationAccount: jest.fn()
}));

const app = express();
app.use(express.json());
app.use('/api/auth', authRouter);

beforeEach(() => {
  jest.clearAllMocks();
  Organization.findByEmail.mockResolvedValue(null);
  Organization.findByRegistrationNumber.mockResolvedValue(null);
  User.findByEmail.mockResolvedValue(null);
  Role.findByName.mockImplementation(async roleName => ({
    role_id: roleName === 'HOSPITAL' ? 3 : 5,
    role_name: roleName
  }));
  createOrganizationAccount.mockResolvedValue({
    orgId: 10,
    user: { user_id: 20, role_id: 3 }
  });
});

test.each([
  {
    route: '/register-hospital',
    role: 'HOSPITAL',
    email: 'hospital@example.test',
    payload: {
      name: 'Test Hospital',
      type: 'Private',
      registration_number: 'HOSP-TEST-1',
      official_email: 'hospital@example.test',
      phone: '9800000001',
      password: 'test-password',
      address: 'Test address',
      operating_hours: '24/7',
      operating_licence: 'test-license',
      registration_certificate: 'test-certificate',
      authorized_representative_name: 'Test Representative',
      identity_document: 'test-id',
      authorization_letter: 'test-letter',
      blood_bank_available: false
    }
  },
  {
    route: '/register-blood-bank',
    role: 'BLOOD_BANK',
    email: 'bank@example.test',
    payload: {
      name: 'Test Blood Bank',
      registration_number: 'BANK-TEST-1',
      pan: 'TEST-PAN',
      official_email: 'bank@example.test',
      phone: '9800000002',
      password: 'test-password',
      address: 'Test address',
      hours: '24/7',
      operating_licence: 'test-license',
      registration_certificate: 'test-certificate',
      representative_identity_document: 'test-id',
      authorization_letter: 'test-letter'
    }
  }
])('registers a login-capable $role account', async ({ route, role, email, payload }) => {
  const response = await request(app).post(`/api/auth${route}`).send(payload);

  expect(response.status).toBe(201);
  expect(createOrganizationAccount).toHaveBeenCalledTimes(1);
  const [organizationData, userData] = createOrganizationAccount.mock.calls[0];
  expect(organizationData.org_type).toBe(role);
  expect(userData.email).toBe(email);
  expect(userData.role_name).toBe(role);
  expect(userData.password_hash).not.toBe(payload.password);
});
