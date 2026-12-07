const { ObjectId } = require('mongodb');
const { getMongoDb } = require('../db/mongo');

class MongoUserRepository {
  async _collection() {
    const db = await getMongoDb();
    return db.collection('users');
  }

  _map(doc) {
    if (!doc) return null;
    return {
      id: doc._id.toString(),
      name: doc.name,
      email: doc.email,
      created_at: doc.created_at
    };
  }

  async findAll() {
    const col = await this._collection();
    const docs = await col.find({}).toArray();
    return docs.map(d => this._map(d));
  }

  async findById(id) {
    if (!ObjectId.isValid(id)) return null;
    const col = await this._collection();
    const doc = await col.findOne({ _id: new ObjectId(id) });
    return this._map(doc);
  }

  async create({ name, email }) {
    const col = await this._collection();
    try {
      const doc = { name, email, created_at: new Date().toISOString() };
      const res = await col.insertOne(doc);
      return this._map({ _id: res.insertedId, ...doc });
    } catch (err) {
      if (err.code === 11000) {
        const conflict = new Error('Email already exists');
        conflict.status = 409;
        throw conflict;
      }
      throw err;
    }
  }

  async update(id, { name, email }) {
    if (!ObjectId.isValid(id)) return null;
    const col = await this._collection();
    const updateFields = {};
    if (name !== undefined) updateFields.name = name;
    if (email !== undefined) updateFields.email = email;

    try {
      const doc = await col.findOneAndUpdate(
        { _id: new ObjectId(id) },
        { $set: updateFields },
        { returnDocument: 'after' }
      );
      return this._map(doc);
    } catch (err) {
      if (err.code === 11000) {
        const conflict = new Error('Email already exists');
        conflict.status = 409;
        throw conflict;
      }
      throw err;
    }
  }

  async delete(id) {
    if (!ObjectId.isValid(id)) return false;
    const col = await this._collection();
    const res = await col.deleteOne({ _id: new ObjectId(id) });
    return res.deletedCount > 0;
  }
}

module.exports = MongoUserRepository;
