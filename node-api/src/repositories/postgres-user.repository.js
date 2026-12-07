const pool = require('../db/postgres');

class PostgresUserRepository {
  async findAll() {
    const { rows } = await pool.query('SELECT id, name, email, created_at FROM users ORDER BY id ASC');
    return rows;
  }

  async findById(id) {
    const numId = Number(id);
    if (Number.isNaN(numId)) return null;
    const { rows } = await pool.query('SELECT id, name, email, created_at FROM users WHERE id = $1', [numId]);
    return rows[0] || null;
  }

  async create({ name, email }) {
    try {
      const { rows } = await pool.query(
        'INSERT INTO users (name, email) VALUES ($1, $2) RETURNING id, name, email, created_at',
        [name, email]
      );
      return rows[0];
    } catch (err) {
      if (err.code === '23505') {
        const conflict = new Error('Email already exists');
        conflict.status = 409;
        throw conflict;
      }
      throw err;
    }
  }

  async update(id, { name, email }) {
    const numId = Number(id);
    if (Number.isNaN(numId)) return null;
    try {
      const { rows } = await pool.query(
        'UPDATE users SET name = COALESCE($1, name), email = COALESCE($2, email) WHERE id = $3 RETURNING id, name, email, created_at',
        [name || null, email || null, numId]
      );
      return rows[0] || null;
    } catch (err) {
      if (err.code === '23505') {
        const conflict = new Error('Email already exists');
        conflict.status = 409;
        throw conflict;
      }
      throw err;
    }
  }

  async delete(id) {
    const numId = Number(id);
    if (Number.isNaN(numId)) return false;
    const { rowCount } = await pool.query('DELETE FROM users WHERE id = $1', [numId]);
    return rowCount > 0;
  }
}

module.exports = PostgresUserRepository;
