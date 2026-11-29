const { getFirebaseDb, isFirebaseReady } = require('../firebase');

function ref(path) {
  if (!isFirebaseReady()) return null;
  return getFirebaseDb().ref(path);
}

async function set(path, data) {
  const r = ref(path);
  if (!r) throw new Error('Firebase not initialized');
  await r.set(data);
  return data;
}

async function push(path, data) {
  const r = ref(path);
  if (!r) throw new Error('Firebase not initialized');
  const newRef = await r.push(data);
  return { key: newRef.key, ...data };
}

async function get(path) {
  const r = ref(path);
  if (!r) throw new Error('Firebase not initialized');
  const snapshot = await r.once('value');
  return snapshot.val() || null;
}

async function update(path, data) {
  const r = ref(path);
  if (!r) throw new Error('Firebase not initialized');
  await r.update(data);
  return data;
}

async function remove(path) {
  const r = ref(path);
  if (!r) throw new Error('Firebase not initialized');
  await r.remove();
  return true;
}

module.exports = {
  ref,
  set,
  push,
  get,
  update,
  remove,
  isFirebaseReady,
};
