const pool = require('../db/postgres');

class AccountService {
  async getAllAccounts() {
    const { rows } = await pool.query('SELECT id, user_id, balance FROM accounts ORDER BY id ASC');
    return rows;
  }

  async transfer(fromAccountId, toAccountId, amount) {
    const numericAmount = Number(amount);
    if (!numericAmount || numericAmount <= 0) {
      const err = new Error('Transfer amount must be positive');
      err.status = 400;
      throw err;
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      const fromRes = await client.query(
        'SELECT id, balance FROM accounts WHERE id = $1 FOR UPDATE',
        [fromAccountId]
      );
      if (fromRes.rows.length === 0) {
        const err = new Error('Source account not found');
        err.status = 404;
        throw err;
      }

      const toRes = await client.query(
        'SELECT id, balance FROM accounts WHERE id = $1 FOR UPDATE',
        [toAccountId]
      );
      if (toRes.rows.length === 0) {
        const err = new Error('Destination account not found');
        err.status = 404;
        throw err;
      }

      const currentBalance = Number(fromRes.rows[0].balance);
      if (currentBalance < numericAmount) {
        const err = new Error('Insufficient funds (ROLLBACK executed)');
        err.status = 400;
        throw err;
      }

      await client.query('UPDATE accounts SET balance = balance - $1 WHERE id = $2', [numericAmount, fromAccountId]);
      await client.query('UPDATE accounts SET balance = balance + $1 WHERE id = $2', [numericAmount, toAccountId]);

      await client.query('COMMIT');
      return { status: 'committed', fromAccountId, toAccountId, amount: numericAmount };
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }
}

module.exports = AccountService;
