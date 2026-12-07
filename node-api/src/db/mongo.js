const { MongoClient } = require('mongodb');

let client = null;
let db = null;

async function getMongoDb() {
  if (db) return db;
  const uri = process.env.MONGO_URI || 'mongodb://appuser:secret@localhost:27017/appdb?authSource=admin';
  const dbName = process.env.MONGO_DB || 'appdb';

  client = new MongoClient(uri, { maxPoolSize: 15 });
  await client.connect();
  db = client.db(dbName);

  // Унікальний індекс на email для колекції users
  await db.collection('users').createIndex({ email: 1 }, { unique: true });
  return db;
}

module.exports = { getMongoDb };
