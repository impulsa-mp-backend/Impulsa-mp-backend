const mongoose = require('mongoose');

const paymentSchema = new mongoose.Schema({
  providerPaymentId: { type: String, default: null },
  status: {
    type: String,
    enum: ['pending', 'approved', 'authorized', 'in_process', 'in_mediation', 'rejected', 'cancelled', 'refunded', 'charged_back'],
    default: 'pending',
  },
  approvedAt: { type: Date, default: null },
  transactionAmount: { type: Number, default: null },
  currency: { type: String, default: null },
}, { _id: false });

const orderSchema = new mongoose.Schema({
  externalReference: { type: String, required: true, unique: true },
  plan: {
    key: { type: String, required: true, enum: ['primer', 'marca', 'total'] },
    name: { type: String, required: true },
    amount: { type: Number, required: true, min: 1 },
    currency: { type: String, required: true, enum: ['CLP'] },
  },
  status: {
    type: String,
    enum: ['pending_payment', 'payment_failed', 'paid', 'cancelled', 'refunded', 'charged_back'],
    default: 'pending_payment',
    index: true,
  },
  fulfillmentStatus: {
    type: String,
    enum: ['locked', 'unlocked'],
    default: 'locked',
  },
  checkout: {
    provider: { type: String, enum: ['mercadopago'], default: 'mercadopago' },
    preferenceId: { type: String, default: null },
  },
  payment: { type: paymentSchema, default: () => ({}) },
}, { timestamps: true, versionKey: false });

orderSchema.index(
  { 'payment.providerPaymentId': 1 },
  { unique: true, partialFilterExpression: { 'payment.providerPaymentId': { $type: 'string' } } }
);

module.exports = mongoose.models.Order || mongoose.model('Order', orderSchema);
