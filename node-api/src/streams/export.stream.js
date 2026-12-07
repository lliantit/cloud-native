const fs = require('fs');
const path = require('path');
const { Readable, Transform } = require('stream');
const pool = require('../db/postgres');
const { getMongoDb } = require('../db/mongo');

async function exportUsersToCsv(getWsManager) {
  const repoType = (process.env.REPO_TYPE || 'postgres').toLowerCase();
  const outputPath = path.join(__dirname, '../../data/export.csv');
  const batchSize = 100;

  let total = 0;
  let offset = 0;
  let processed = 0;

  if (repoType === 'mongo') {
    const db = await getMongoDb();
    total = await db.collection('users').countDocuments();
  } else {
    const res = await pool.query('SELECT COUNT(*)::int AS cnt FROM users');
    total = res.rows[0].cnt;
  }

  // Readable Stream: читає дані з БД порціями (batch)
  const dbReadable = new Readable({
    objectMode: true,
    async read() {
      try {
        let rows = [];
        if (repoType === 'mongo') {
          const db = await getMongoDb();
          const docs = await db.collection('users').find({}).skip(offset).limit(batchSize).toArray();
          rows = docs.map(d => ({ id: d._id.toString(), name: d.name, email: d.email, created_at: d.created_at }));
        } else {
          const res = await pool.query('SELECT id, name, email, created_at FROM users ORDER BY id ASC LIMIT $1 OFFSET $2', [batchSize, offset]);
          rows = res.rows;
        }

        if (rows.length === 0) {
          this.push(null);
          return;
        }

        offset += rows.length;
        for (const row of rows) {
          this.push(row);
        }
      } catch (err) {
        this.destroy(err);
      }
    }
  });

  // Transform Stream: перетворює об'єкт у CSV-рядок і шле WS-прогрес
  let headerWritten = false;
  const csvTransform = new Transform({
    writableObjectMode: true,
    transform(row, encoding, callback) {
      let chunk = '';
      if (!headerWritten) {
        chunk += 'id,name,email,created_at\n';
        headerWritten = true;
      }
      chunk += `${row.id},"${row.name}","${row.email}",${row.created_at || ''}\n`;
      processed++;

      const ws = getWsManager && getWsManager();
      if (ws) {
        ws.broadcast({ type: 'export_progress', processed, total });
      }
      callback(null, chunk);
    }
  });

  const writable = fs.createWriteStream(outputPath, { highWaterMark: 64 * 1024 });

  return new Promise((resolve, reject) => {
    dbReadable.on('error', reject);
    csvTransform.on('error', reject);
    writable.on('error', reject);
    writable.on('finish', () => resolve({ outputPath, processed, total, repoType }));

    dbReadable.pipe(csvTransform).pipe(writable);
  });
}

module.exports = { exportUsersToCsv };
