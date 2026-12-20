const express = require('express');
const pool = require('../config/db');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();
router.use(requireAuth);

function validateAddress(a) {
  return (
    typeof a.recipient_name === 'string' &&
    a.recipient_name.trim().length >= 2 &&
    typeof a.phone === 'string' &&
    /^[+0-9() -]{7,30}$/.test(a.phone) &&
    typeof a.address_line_1 === 'string' &&
    a.address_line_1.trim().length > 0 &&
    typeof a.city === 'string' && a.city.trim().length > 0 &&
    typeof a.state_region === 'string' && a.state_region.trim().length > 0 &&
    typeof a.postal_code === 'string' &&
    /^[A-Za-z0-9 -]{3,20}$/.test(a.postal_code) &&
    typeof a.country_code === 'string' &&
    /^[A-Z]{2}$/.test(a.country_code) &&
    ['shipping', 'billing', 'both'].includes(a.address_type) &&
    (a.address_line_2 == null || typeof a.address_line_2 === 'string')
  );
}

const fields = `
  recipient_name, phone, address_line_1, address_line_2,
  city, state_region, postal_code, country_code, address_type, is_default
`;

router.get('/', async (req, res) => {
  try {
    const [rows] = await pool.execute(
      `SELECT id, ${fields}, created_at, updated_at
       FROM addresses WHERE user_id = ? ORDER BY is_default DESC, id DESC`,
      [req.user.id]
    );
    return res.json({ data: rows });
  } catch (error) {
    return res.status(500).json({ error: 'Unable to fetch addresses' });
  }
});

router.post('/', async (req, res) => {
  const a = req.body || {};
  if (!validateAddress(a)) {
    return res.status(400).json({ error: 'Invalid or incomplete address details' });
  }

  const isDefault = a.is_default === true;
  const connection = await pool.getConnection();

  try {
    await connection.beginTransaction();

    if (isDefault) {
      await connection.execute(
        'UPDATE addresses SET is_default = FALSE WHERE user_id = ?',
        [req.user.id]
      );
    }

    const [result] = await connection.execute(
      `INSERT INTO addresses
       (user_id, address_type, recipient_name, phone, address_line_1,
        address_line_2, city, state_region, postal_code, country_code, is_default)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        req.user.id, a.address_type, a.recipient_name.trim(), a.phone,
        a.address_line_1.trim(), a.address_line_2 || null,
        a.city.trim(), a.state_region.trim(), a.postal_code.trim(),
        a.country_code, isDefault
      ]
    );

    await connection.commit();
    return res.status(201).json({ data: { id: result.insertId } });
  } catch (error) {
    await connection.rollback();
    return res.status(500).json({ error: 'Unable to save address' });
  } finally {
    connection.release();
  }
});

router.patch('/:id', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) {
    return res.status(400).json({ error: 'Invalid address id' });
  }

  const connection = await pool.getConnection();

  try {
    await connection.beginTransaction();

    const [rows] = await connection.execute(
      `SELECT ${fields} FROM addresses WHERE id = ? AND user_id = ? FOR UPDATE`,
      [id, req.user.id]
    );

    if (!rows.length) {
      await connection.rollback();
      return res.status(404).json({ error: 'Address not found' });
    }

    const a = { ...rows[0], ...req.body };
    a.is_default = req.body.is_default === undefined ? Boolean(rows[0].is_default) : req.body.is_default === true;
    a.is_default = Object.prototype.hasOwnProperty.call(req.body, 'is_default')
      ? req.body.is_default === true
      : Boolean(rows[0].is_default);
    if (!validateAddress(a)) {
      await connection.rollback();
      return res.status(400).json({ error: 'Invalid or incomplete address details' });
    }

    if (a.is_default === true) {
      await connection.execute(
        'UPDATE addresses SET is_default = FALSE WHERE user_id = ?',
        [req.user.id]
      );
    }

    await connection.execute(
      `UPDATE addresses SET
       address_type = ?, recipient_name = ?, phone = ?, address_line_1 = ?,
       address_line_2 = ?, city = ?, state_region = ?, postal_code = ?,
       country_code = ?, is_default = ?
       WHERE id = ? AND user_id = ?`,
      [
        a.address_type, a.recipient_name.trim(), a.phone,
        a.address_line_1.trim(), a.address_line_2 || null,
        a.city.trim(), a.state_region.trim(), a.postal_code.trim(),
        a.country_code, a.is_default === true, id, req.user.id
      ]
    );

    await connection.commit();
    return res.json({ data: { id } });
  } catch (error) {
    await connection.rollback();
    return res.status(500).json({ error: 'Unable to update address' });
  } finally {
    connection.release();
  }
});

router.delete('/:id', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) {
    return res.status(400).json({ error: 'Invalid address id' });
  }

  try {
    const [result] = await pool.execute(
      'DELETE FROM addresses WHERE id = ? AND user_id = ?',
      [id, req.user.id]
    );

    if (!result.affectedRows) {
      return res.status(404).json({ error: 'Address not found' });
    }

    return res.status(204).end();
  } catch (error) {
    if (error.code === 'ER_ROW_IS_REFERENCED_2') {
      return res.status(409).json({ error: 'Address is linked to an existing order' });
    }
    return res.status(500).json({ error: 'Unable to delete address' });
  }
});

module.exports = router;
