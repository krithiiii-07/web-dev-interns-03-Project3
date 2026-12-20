require('dotenv').config();
const bcrypt = require('bcryptjs');
const pool = require('../../src/config/db');

const categories = [
  ['Electronics', 'electronics'],
  ['Home & Kitchen', 'home-kitchen'],
  ['Fashion', 'fashion'],
  ['Books', 'books'],
  ['Sports', 'sports'],
];

const products = [
  ['Wireless Mouse', 'Ergonomic wireless mouse', 599, 35, 8, 1],
  ['Bluetooth Headphones', 'Over-ear wireless headphones', 1999, 12, 5, 1],
  ['USB-C Cable', 'Fast charging cable', 299, 50, 10, 1],
  ['Laptop Stand', 'Adjustable aluminium stand', 1299, 7, 5, 1],
  ['Power Bank', '10000mAh portable charger', 1499, 0, 6, 1],
  ['LED Desk Lamp', 'Dimmable study lamp', 899, 18, 5, 2],
  ['Water Bottle', 'Insulated stainless steel bottle', 499, 40, 8, 2],
  ['Storage Organizer', 'Multi-purpose storage box', 349, 22, 5, 2],
  ['Cookware Set', 'Non-stick cookware set', 2499, 6, 4, 2],
  ['Coffee Mug', 'Ceramic coffee mug', 199, 0, 5, 2],
  ['Cotton T-Shirt', 'Regular fit cotton t-shirt', 499, 30, 8, 3],
  ['Denim Jeans', 'Classic fit denim jeans', 1299, 14, 5, 3],
  ['Backpack', 'Everyday laptop backpack', 999, 9, 5, 3],
  ['Running Shoes', 'Lightweight running shoes', 2199, 4, 6, 3],
  ['Wrist Watch', 'Minimal everyday wrist watch', 1599, 11, 4, 3],
  ['JavaScript Basics', 'Beginner programming guide', 450, 25, 5, 4],
  ['Clean Code', 'Software craftsmanship book', 650, 8, 5, 4],
  ['Data Structures', 'Data structures and algorithms guide', 550, 16, 5, 4],
  ['Web Development', 'Full-stack web development guide', 720, 3, 5, 4],
  ['Database Systems', 'Introduction to database systems', 680, 13, 4, 4],
  ['Yoga Mat', 'Non-slip exercise yoga mat', 799, 20, 5, 5],
  ['Skipping Rope', 'Adjustable skipping rope', 249, 45, 10, 5],
  ['Dumbbell Set', 'Pair of 2kg dumbbells', 899, 5, 5, 5],
  ['Football', 'Training football', 699, 17, 5, 5],
  ['Cricket Bat', 'Practice cricket bat', 1199, 2, 4, 5],
  ['Webcam', '1080p USB webcam', 1799, 10, 4, 1],
  ['Keyboard', 'Compact USB keyboard', 799, 28, 7, 1],
  ['Air Fryer', 'Compact digital air fryer', 3999, 3, 4, 2],
  ['Hoodie', 'Fleece casual hoodie', 1099, 15, 5, 3],
  ['Notebook Set', 'Pack of three notebooks', 199, 60, 12, 4],
];

async function seed() {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();

    for (const [name, slug] of categories) {
      await connection.execute(
        'INSERT INTO categories (name, slug) VALUES (?, ?) ON DUPLICATE KEY UPDATE name = VALUES(name)',
        [name, slug]
      );
    }

    const [categoryRows] = await connection.execute('SELECT id, slug FROM categories');
    const categoryIds = Object.fromEntries(categoryRows.map((row) => [row.slug, row.id]));
    for (const [name, description, price, stock, threshold, categoryNumber] of products) {
      const slug = categories[categoryNumber - 1][1];
      await connection.execute(
        `INSERT INTO products
         (category_id, name, description, price, price_minor_units, stock_quantity, reorder_threshold)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [categoryIds[slug], name, description, price, price * 100, stock, threshold]
      );
    }

    const adminHash = await bcrypt.hash('Admin@12345', 10);
    const customerHash = await bcrypt.hash('Customer@12345', 10);
    await connection.execute(
      `INSERT INTO users (name, email, password_hash, role)
       VALUES (?, ?, ?, 'admin')
       ON DUPLICATE KEY UPDATE name = VALUES(name)`,
      ['Demo Admin', 'admin@example.com', adminHash]
    );
    await connection.execute(
      `INSERT INTO users (name, email, password_hash, role)
       VALUES (?, ?, ?, 'customer')
       ON DUPLICATE KEY UPDATE name = VALUES(name)`,
      ['Demo Customer', 'customer@example.com', customerHash]
    );

    await connection.commit();
    console.log('Seed completed: 5 categories, 30 products, 2 demo users.');
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
    await pool.end();
  }
}

seed().catch((error) => {
  console.error('Seed failed:', error.message);
  process.exit(1);
});
