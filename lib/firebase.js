import { initializeApp, getApps, cert } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';

let _adminDb = null;

export function getAdminDb() {
  if (_adminDb) return _adminDb;
  if (!getApps().length) {
    const serviceAccountJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
    if (!serviceAccountJson) {
      throw new Error('FIREBASE_SERVICE_ACCOUNT_JSON env var is not set.');
    }
    initializeApp({ credential: cert(JSON.parse(serviceAccountJson)) });
  }
  _adminDb = getFirestore();
  return _adminDb;
}
