require('dotenv').config();
const app = require('./app');
const { expireStockReservations } = require('./services/stockReservationService');

const port = Number(process.env.PORT || 5000);
app.listen(port, () => {
  console.log(`Backend running on http://localhost:${port}`);
});

const reservationExpiryWorker = setInterval(() => {
  expireStockReservations().catch(() => {
    console.error('Stock reservation expiry sweep failed');
  });
}, 30000);
reservationExpiryWorker.unref();
