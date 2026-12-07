const PostgresUserRepository = require('./postgres-user.repository');
const MongoUserRepository = require('./mongo-user.repository');

class ObservedUserRepository {
  constructor(innerRepo, eventLogger, getWsManager) {
    this.inner = innerRepo;
    this.eventLogger = eventLogger;
    this.getWsManager = getWsManager;
  }

  _notify(type, data) {
    if (this.eventLogger) {
      this.eventLogger.log(type, data);
    }
    const ws = this.getWsManager && this.getWsManager();
    if (ws) {
      ws.broadcast({ type, data, timestamp: new Date().toISOString() });
    }
  }

  findAll() { return this.inner.findAll(); }
  findById(id) { return this.inner.findById(id); }

  async create(payload) {
    const created = await this.inner.create(payload);
    this._notify('user_created', created);
    return created;
  }

  async update(id, payload) {
    const updated = await this.inner.update(id, payload);
    if (updated) this._notify('user_updated', updated);
    return updated;
  }

  async delete(id) {
    const deleted = await this.inner.delete(id);
    if (deleted) this._notify('user_deleted', { id });
    return deleted;
  }
}

function createUserRepository(eventLogger, getWsManager) {
  const type = (process.env.REPO_TYPE || 'postgres').toLowerCase();
  console.log('[Repository Factory] Active REPO_TYPE:', type);

  let baseRepo;
  if (type === 'mongo') {
    baseRepo = new MongoUserRepository();
  } else {
    baseRepo = new PostgresUserRepository();
  }

  return new ObservedUserRepository(baseRepo, eventLogger, getWsManager);
}

module.exports = { createUserRepository };
