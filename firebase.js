const fs = require('fs');
const path = require('path');
const { getApps, getApp, initializeApp, cert } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');

let db = null;
let usingMock = false;
const memoryReviews = [];

/**
 * Normalizes a movie title for case-insensitive fallback matching.
 */
function normalizeTitle(title) {
  return String(title || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * Extracts canonical IMDb ID (tt...) if present.
 */
function extractImdbId(value) {
  const match = String(value || '').trim().match(/(tt\d{5,})/i);
  return match ? match[1].toLowerCase() : null;
}

/**
 * Initializes and returns the Firestore instance for 602movies.
 * Falls back to an in-memory store when no Firebase credentials are configured.
 */
function getMoviesFirestore() {
  if (db) return db;

  const serviceAccountPath =
    process.env.FIREBASE_SERVICE_ACCOUNT_PATH ||
    (fs.existsSync(path.resolve(__dirname, 'firebase-service-account.json'))
      ? path.resolve(__dirname, 'firebase-service-account.json')
      : null);
  const databaseId = process.env.FIREBASE_DATABASE_ID || undefined;

  try {
    let serviceAccount = null;

    if (process.env.FIREBASE_SERVICE_ACCOUNT_JSON) {
      serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON);
    } else if (process.env.FIREBASE_SERVICE_ACCOUNT_BASE64) {
      const decoded = Buffer.from(process.env.FIREBASE_SERVICE_ACCOUNT_BASE64, 'base64').toString('utf8');
      serviceAccount = JSON.parse(decoded);
    } else if (serviceAccountPath && fs.existsSync(serviceAccountPath)) {
      serviceAccount = JSON.parse(fs.readFileSync(path.resolve(serviceAccountPath), 'utf8'));
    }

    if (serviceAccount) {
      const app = getApps().length
        ? getApp()
        : initializeApp({
            credential: cert(serviceAccount),
            projectId: serviceAccount.project_id
          });
      db = databaseId ? getFirestore(app, databaseId) : getFirestore(app);
      usingMock = false;
      console.log(`[602movies] Connected to Firestore${databaseId ? ` (database: ${databaseId})` : ''}.`);
      return db;
    }

    if (process.env.FIREBASE_PROJECT_ID || process.env.GOOGLE_APPLICATION_CREDENTIALS) {
      const app = getApps().length ? getApp() : initializeApp();
      db = databaseId ? getFirestore(app, databaseId) : getFirestore(app);
      usingMock = false;
      console.log(`[602movies] Connected to Firestore via ADC${databaseId ? ` (database: ${databaseId})` : ''}.`);
      return db;
    }
  } catch (err) {
    console.warn('[602movies] Firestore init failed, falling back to in-memory store:', err.message);
  }

  usingMock = true;
  console.warn('[602movies] No Firebase credentials found — using in-memory review store for local dev.');
  return null;
}

/**
 * Persists a movie review document into the `movie_reviews` collection.
 */
async function saveMovieReview(reviewInput) {
  const firestore = getMoviesFirestore();
  const rawMovieId = String(reviewInput.movieId || '').trim();
  const imdbId = extractImdbId(reviewInput.imdbId || rawMovieId);
  const tmdbId = reviewInput.tmdbId ? String(reviewInput.tmdbId).trim() : null;
  const title = reviewInput.title ? String(reviewInput.title).trim() : null;
  const year = reviewInput.year ? Number(reviewInput.year) || null : null;

  const docData = {
    username: String(reviewInput.username || '').trim(),
    discordUserId: reviewInput.discordUserId ? String(reviewInput.discordUserId).trim() : null,
    movieId: rawMovieId || imdbId || (tmdbId ? `tmdb:${tmdbId}` : ''),
    imdbId,
    tmdbId,
    title,
    normalizedTitle: title ? normalizeTitle(title) : null,
    year,
    rating: parseFloat(reviewInput.rating),
    review: String(reviewInput.review || '').trim(),
    source: reviewInput.source || 'web',
    createdAt: new Date().toISOString()
  };

  if (!firestore) {
    const id = `mem_${Date.now()}_${memoryReviews.length + 1}`;
    const saved = { id, ...docData };
    memoryReviews.push(saved);
    return saved;
  }

  const ref = await firestore.collection('movie_reviews').add(docData);
  return { id: ref.id, ...docData };
}

/**
 * Lists movie reviews with optional filtering by movieId, imdbId, tmdbId, or discordUserId.
 */
async function listMovieReviews(filters = {}) {
  const firestore = getMoviesFirestore();
  let items = [];

  if (!firestore) {
    items = [...memoryReviews];
  } else {
    let query = firestore.collection('movie_reviews');
    if (filters.discordUserId) {
      query = query.where('discordUserId', '==', String(filters.discordUserId).trim());
    } else if (filters.imdbId) {
      query = query.where('imdbId', '==', extractImdbId(filters.imdbId));
    } else if (filters.tmdbId) {
      query = query.where('tmdbId', '==', String(filters.tmdbId).trim());
    } else if (filters.movieId) {
      query = query.where('movieId', '==', String(filters.movieId).trim());
    }

    const snap = await query.get();
    snap.forEach((doc) => {
      items.push({ id: doc.id, ...doc.data() });
    });
  }

  // Apply any remaining filters in-memory (keeps Firestore composite index requirements minimal)
  return items
    .filter((r) => {
      if (filters.movieId && r.movieId !== String(filters.movieId).trim()) return false;
      if (filters.imdbId && r.imdbId !== extractImdbId(filters.imdbId)) return false;
      if (filters.tmdbId && String(r.tmdbId || '') !== String(filters.tmdbId).trim()) return false;
      if (filters.discordUserId && r.discordUserId !== String(filters.discordUserId).trim()) return false;
      return true;
    })
    .sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
}

function isUsingMockStore() {
  getMoviesFirestore();
  return usingMock;
}

module.exports = {
  getMoviesFirestore,
  saveMovieReview,
  listMovieReviews,
  isUsingMockStore,
  normalizeTitle,
  extractImdbId
};
