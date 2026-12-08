
import mongoose, { Document, Schema, Model } from 'mongoose';

export interface ITransaction extends Document {
    userId: mongoose.Types.ObjectId;
    amount: number;
    currency: 'CHF' | 'EUR' | 'USD' | 'GBP';
    type: 'DEPOSIT' | 'WITHDRAWAL' | 'PURCHASE' | 'REFUND' | 'TRANSFER' | 'DISPUTE';
    status: 'PENDING' | 'COMPLETED' | 'FAILED' | 'CANCELLED' | 'DISPUTED';
    description?: string;
    referenceId?: string;
    stripePaymentIntentId?: string;
    metadata?: any;
    createdAt: Date;
    updatedAt: Date;
}

const transactionSchema = new Schema<ITransaction>(
    {
        userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
        amount: { type: Number, required: true },
        currency: { type: String, enum: ['CHF', 'EUR', 'USD', 'GBP'], default: 'CHF' },
        type: { type: String, enum: ['DEPOSIT', 'WITHDRAWAL', 'PURCHASE', 'REFUND', 'TRANSFER', 'DISPUTE'], required: true, index: true },
        status: { type: String, enum: ['PENDING', 'COMPLETED', 'FAILED', 'CANCELLED', 'DISPUTED'], default: 'PENDING', index: true },
        description: { type: String },
        referenceId: { type: String, unique: true, sparse: true },
        stripePaymentIntentId: { type: String, index: true, sparse: true },
        metadata: { type: Schema.Types.Mixed }
    },
    { timestamps: true }
);

export const TransactionModel: Model<ITransaction> = mongoose.models.Transaction || mongoose.model<ITransaction>('Transaction', transactionSchema);
export default TransactionModel;
