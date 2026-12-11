const express = require('express');
const { authenticate } = require('../middleware/auth');
const { sendDbError } = require('../utils/dbErrors');
const router = express.Router();
router.use(authenticate);
router.use(require('../middleware/planEnforcement').enforceActiveBilling); // SEC-05 S11: read-only when subscription past_due/canceled

// Get all notifications (optionally filtered by user_id)
router.get('/', async (req, res) => {
  try {
    const pool = req.db || req.app.locals.pool; // SEC-05: tenant-scoped per request
    // A person reads their own notifications. ?userId= for someone else is honoured for an
    // admin only; it used to return anyone's (or, without it, everyone's) to any staff member.
    const asked = req.query.userId;
    const userId = asked && String(asked) !== String(req.user.id) && req.user.role === 'admin' ? asked : req.user.id;
    const query = 'SELECT * FROM notifications WHERE user_id::text = $1::text ORDER BY created_at DESC LIMIT 50';
    const params = [userId];

    const result = await pool.query(query, params);
    res.json(result.rows);
  } catch (error) {
    console.error('Error fetching notifications:', error);
    res.status(500).json({ error: 'Failed to fetch notifications' });
  }
});

// Create new notification
router.post('/', async (req, res) => {
  const { userId, type, message, read } = req.body;

  if (!message) {
    return res.status(400).json({ error: 'message is required' });
  }

  try {
    const pool = req.db || req.app.locals.pool; // SEC-05: tenant-scoped per request
    const result = await pool.query(
      `INSERT INTO notifications (user_id, type, message, read, created_at)
       VALUES ($1, $2, $3, $4, NOW())
       RETURNING *`,
      [userId, type, message, read || false]
    );
    res.status(201).json(result.rows[0]);
  } catch (error) {
    console.error('Error creating notification:', error);
    // A constraint the request broke is the caller's to fix, not a server fault.
    if (sendDbError(res, error, 'Failed to create notification')) return;
    res.status(500).json({ error: 'Failed to create notification' });
  }
});

// Mark notification as read
router.put('/:id/read', async (req, res) => {
  try {
    const pool = req.db || req.app.locals.pool; // SEC-05: tenant-scoped per request
    const result = await pool.query(
      'UPDATE notifications SET read = true WHERE id = $1 AND (user_id::text = $2::text OR $3) RETURNING *',
      [req.params.id, req.user.id, req.user.role === 'admin']
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Notification not found' });
    }
    res.json(result.rows[0]);
  } catch (error) {
    console.error('Error updating notification:', error);
    // A constraint the request broke is the caller's to fix, not a server fault.
    if (sendDbError(res, error, 'Failed to update notification')) return;
    res.status(500).json({ error: 'Failed to update notification' });
  }
});

// Delete notification
router.delete('/:id', async (req, res) => {
  try {
    const pool = req.db || req.app.locals.pool; // SEC-05: tenant-scoped per request
    const result = await pool.query(
      'DELETE FROM notifications WHERE id = $1 AND (user_id::text = $2::text OR $3) RETURNING *',
      [req.params.id, req.user.id, req.user.role === 'admin']
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Notification not found' });
    }
    res.json({ message: 'Notification deleted successfully' });
  } catch (error) {
    console.error('Error deleting notification:', error);
    // A constraint the request broke is the caller's to fix, not a server fault.
    if (sendDbError(res, error, 'Failed to delete notification')) return;
    res.status(500).json({ error: 'Failed to delete notification' });
  }
});

// Clear all notifications (optionally filtered by user_id)
router.delete('/', async (req, res) => {
  try {
    const pool = req.db || req.app.locals.pool; // SEC-05: tenant-scoped per request
    // "Clear all" clears the caller's own notifications. It used to delete every notification
    // in the practice, for every user. An admin may clear another user's with ?userId=.
    const asked = req.query.userId;
    const userId = asked && String(asked) !== String(req.user.id) && req.user.role === 'admin' ? asked : req.user.id;
    await pool.query('DELETE FROM notifications WHERE user_id::text = $1::text', [userId]);
    res.json({ message: 'Notifications cleared successfully' });
  } catch (error) {
    console.error('Error clearing notifications:', error);
    // A constraint the request broke is the caller's to fix, not a server fault.
    if (sendDbError(res, error, 'Failed to clear notifications')) return;
    res.status(500).json({ error: 'Failed to clear notifications' });
  }
});

module.exports = router;