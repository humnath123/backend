const admin = require('firebase-admin');
const { getDatabase } = require('firebase-admin/database');
const { getAuth } = require('firebase-admin/auth');
const path = require('path');
const fs = require('fs');
require('dotenv').config();

let firebaseDb = null;
let firebaseAuth = null;
let firebaseInitialized = false;

function initializeFirebase() {
  if (firebaseInitialized) return firebaseDb;

  const serviceAccountPath = path.resolve(
    process.env.FIREBASE_SERVICE_ACCOUNT || './firebase-service-account.json'
  );
  const databaseURL = process.env.FIREBASE_DATABASE_URL;

  if (!databaseURL) {
    console.warn('Firebase: FIREBASE_DATABASE_URL not set, Firebase DB disabled');
    return null;
  }

  try {
    try {
      if (admin.getApps().length === 0) {
        if (fs.existsSync(serviceAccountPath)) {
          admin.initializeApp({
            credential: admin.cert(serviceAccountPath),
            databaseURL: databaseURL,
          });
        } else {
          console.warn('Firebase: Service account file not found at', serviceAccountPath);
          return null;
        }
      }
    } catch (initErr) {
      console.warn('Firebase app init note:', initErr.message);
    }

    firebaseDb = getDatabase(admin.getApp(), databaseURL);
    firebaseAuth = getAuth(admin.getApp());
    firebaseInitialized = true;
    console.log('Firebase Realtime Database initialized:', databaseURL);
    console.log('Firebase Auth initialized');
    return firebaseDb;
  } catch (err) {
    console.error('Firebase initialization failed:', err.message);
    return null;
  }
}

function getFirebaseDb() {
  if (!firebaseInitialized) {
    return initializeFirebase();
  }
  return firebaseDb;
}

function getFirebaseAuth() {
  if (!firebaseInitialized) {
    initializeFirebase();
  }
  return firebaseAuth;
}

function isFirebaseReady() {
  return firebaseInitialized && firebaseDb !== null && firebaseAuth !== null;
}

module.exports = {
  admin,
  getAuth: getFirebaseAuth,
  initializeFirebase,
  getFirebaseDb,
  isFirebaseReady,
  firebaseDb,
  firebaseAuth,
};
