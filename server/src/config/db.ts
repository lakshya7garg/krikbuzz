import mongoose from 'mongoose';

export async function connectDB(mongoUri: string): Promise<typeof mongoose> {
  mongoose.connection.on('error', (err) => {
    console.error('[db] MongoDB runtime error:', err.message);
  });

  mongoose.connection.on('disconnected', () => {
    console.warn('[db] MongoDB disconnected.');
  });

  mongoose.connection.on('reconnected', () => {
    console.log('[db] MongoDB reconnected.');
  });

  try {
    const conn = await mongoose.connect(mongoUri, {
      serverSelectionTimeoutMS: 10000,
    });
    console.log('[db] Connected to MongoDB:', conn.connection.name || '(default)');
    return conn;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error('[db] Failed to connect to MongoDB.');
    console.error(`[db] Reason: ${message}`);
    console.error(
      '[db] Check MONGODB_URI credentials, Atlas Network Access IP allowlist, and cluster status.',
    );
    throw err;
  }
}

export async function disconnectDB(): Promise<void> {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
    console.log('[db] MongoDB connection closed.');
  }
}
