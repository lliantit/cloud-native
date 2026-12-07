const { getMongoDb } = require('../db/mongo');

class EventLogger {
  async log(type, data) {
    try {
      const db = await getMongoDb();
      await db.collection('events').insertOne({
        type,
        data,
        timestamp: new Date().toISOString()
      });
    } catch (err) {
      console.error('[EventLogger] MongoDB write error:', err.message);
    }
  }

  async getRecent(limit = 20) {
    const db = await getMongoDb();
    return db.collection('events')
      .find({})
      .sort({ timestamp: -1 })
      .limit(limit)
      .toArray();
  }
}

module.exports = EventLogger;
