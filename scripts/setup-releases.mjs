import nextEnv from '@next/env';
import mongoose from 'mongoose';
nextEnv.loadEnvConfig(process.cwd());
await mongoose.connect(process.env.MONGO_URI, { dbName: process.env.MONGO_DB_NAME });
try {
  const db = mongoose.connection.db;
  await db.collection('releasedBooks').createIndex({ releaseId: 1 }, { unique: true });
  await db.collection('releasedBooks').createIndex({ ownerEmail: 1, sourceBookId: 1 }, { unique: true });
  await db.collection('releasedBooks').createIndex({ ownerEmail: 1, releasedAt: -1 });
  await db.collection('releaseAttempts').createIndex({ attemptId: 1 }, { unique: true });
  await db.collection('releaseAttempts').createIndex({ state: 1, expiresAt: 1 });
  console.log('Release indexes created.');
} finally { await mongoose.disconnect(); }
