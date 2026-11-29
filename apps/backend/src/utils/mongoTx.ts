import mongoose from 'mongoose';

let supported: boolean | null = null;

/** Les transactions exigent un replica set (ou mongos) ; une base MongoDB autonome les refuse. */
async function supportsTransactions(): Promise<boolean> {
    if (supported !== null) return supported;
    try {
        const hello: any = await mongoose.connection.db!.admin().command({ hello: 1 });
        supported = !!hello.setName || hello.msg === 'isdbgrid';
    } catch {
        supported = false;
    }
    return supported;
}

/**
 * Session de travail pour une suite d'écritures.
 * Replica set : vraie transaction. Base autonome : session sans transaction (commit/abort deviennent sans effet),
 * ce qui évite l'erreur « Transaction numbers are only allowed on a replica set member or mongos ».
 */
export async function beginTx(): Promise<mongoose.ClientSession> {
    const session = await mongoose.startSession();
    if (await supportsTransactions()) {
        session.startTransaction();
    } else {
        session.commitTransaction = async () => {};
        session.abortTransaction = async () => {};
    }
    return session;
}
