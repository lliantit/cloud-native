const express = require('express');
const { createUserRepository } = require('../repositories/user-repository.factory');
const EventLogger = require('../events/event-logger');
const AccountService = require('../services/account.service');
const { exportUsersToCsv } = require('../streams/export.stream');

function createLab6Routes(getWsManager) {
  const router = express.Router();
  const eventLogger = new EventLogger();
  const userRepo = createUserRepository(eventLogger, getWsManager);
  const accountService = new AccountService();

  // Stream-експорт користувачів у CSV
  router.get('/users/export', async (req, res, next) => {
    try {
      const result = await exportUsersToCsv(getWsManager);
      res.json({ status: 'exported', ...result });
    } catch (err) { next(err); }
  });

  // Users CRUD через реальну БД (PostgreSQL або MongoDB)
  router.get('/users', async (req, res, next) => {
    try { res.json(await userRepo.findAll()); } catch (err) { next(err); }
  });

  router.get('/users/:id', async (req, res, next) => {
    try {
      const user = await userRepo.findById(req.params.id);
      if (!user) return res.status(404).json({ error: 'User not found' });
      res.json(user);
    } catch (err) { next(err); }
  });

  router.post('/users', async (req, res, next) => {
    try {
      const { name, email } = req.body || {};
      if (!name || !email) return res.status(400).json({ error: 'name and email are required' });
      const created = await userRepo.create({ name, email });
      res.status(201).json(created);
    } catch (err) {
      if (err.status) return res.status(err.status).json({ error: err.message });
      next(err);
    }
  });

  router.put('/users/:id', async (req, res, next) => {
    try {
      const updated = await userRepo.update(req.params.id, req.body || {});
      if (!updated) return res.status(404).json({ error: 'User not found' });
      res.json(updated);
    } catch (err) {
      if (err.status) return res.status(err.status).json({ error: err.message });
      next(err);
    }
  });

  router.delete('/users/:id', async (req, res, next) => {
    try {
      const ok = await userRepo.delete(req.params.id);
      if (!ok) return res.status(404).json({ error: 'User not found' });
      res.status(204).send();
    } catch (err) { next(err); }
  });

  // Polyglot Persistence: логи подій із MongoDB
  router.get('/events', async (req, res, next) => {
    try { res.json(await eventLogger.getRecent(20)); } catch (err) { next(err); }
  });

  // PostgreSQL Transactions: рахунки та переказ
  router.get('/accounts', async (req, res, next) => {
    try { res.json(await accountService.getAllAccounts()); } catch (err) { next(err); }
  });

  router.post('/accounts/transfer', async (req, res, next) => {
    try {
      const { fromAccountId, toAccountId, amount } = req.body || {};
      const result = await accountService.transfer(fromAccountId, toAccountId, amount);
      res.json(result);
    } catch (err) {
      if (err.status) return res.status(err.status).json({ error: err.message });
      next(err);
    }
  });

  return router;
}

module.exports = createLab6Routes;
