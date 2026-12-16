import {
  type Address,
  type Blockhash,
  getAddressEncoder,
  getBase16Decoder,
  getBase16Encoder,
  getBase58Encoder,
  getCompiledTransactionMessageDecoder,
  getCompiledTransactionMessageEncoder,
  getTransactionDecoder,
  getTransactionEncoder,
  type TransactionMessageBytes,
  type TransactionVersion,
} from "@solana/kit";

const SIGNATURE_LENGTH = 64;
const JSON_OBJECT_START = "{".charCodeAt(0);

/**
 * How the runbook encoded a transaction payload: `wire` is the transaction's
 * wire format, `legacyJson` is the JSON form of a legacy transaction sent by
 * txtx versions that predate v1 transactions.
 */
export type PayloadEncoding = "wire" | "legacyJson";

/** A transaction payload decoded to the wire format wallets sign. */
export type TransactionPayload = {
  wireBytes: Uint8Array;
  encoding: PayloadEncoding;
};

/**
 * Decodes the hex transaction payload of a signing request, with or without a
 * `0x` prefix. Throws if the payload is not hex or not a transaction.
 */
export function decodeTransactionPayload(txHex: string): TransactionPayload {
  const bytes = hexToBytes(txHex);
  // No wire-format transaction starts with `{`: legacy and v0 transactions
  // start with their signature count, and v1 transactions with 0x81.
  if (bytes[0] === JSON_OBJECT_START) {
    const json: LegacyJsonTransaction = JSON.parse(
      new TextDecoder().decode(bytes),
    );
    return { wireBytes: legacyJsonToWire(json), encoding: "legacyJson" };
  }
  return { wireBytes: bytes, encoding: "wire" };
}

/**
 * Encodes a signed transaction as the hex payload the runbook expects back,
 * in the encoding the request arrived in.
 */
export function encodeTransactionPayload(
  wireBytes: Uint8Array,
  encoding: PayloadEncoding,
): string {
  if (encoding === "legacyJson") {
    const json = JSON.stringify(wireToLegacyJson(wireBytes));
    return bytesToHex(new TextEncoder().encode(json));
  }
  return bytesToHex(wireBytes);
}

/**
 * Returns the version of a wire-format transaction and whether any of its
 * required signers has signed it.
 */
export function inspectTransaction(wireBytes: Uint8Array): {
  version: TransactionVersion;
  isPartiallySigned: boolean;
} {
  const transaction = getTransactionDecoder().decode(wireBytes);
  const message = getCompiledTransactionMessageDecoder().decode(
    transaction.messageBytes,
  );
  return {
    version: message.version,
    isPartiallySigned: Object.values(transaction.signatures).some(
      (signature) => signature !== null,
    ),
  };
}

/**
 * Returns a copy of a wire-format transaction with its recent blockhash
 * replaced by `blockhash`. Existing signatures are kept as they are, so they
 * no longer verify.
 */
export function setRecentBlockhash(
  wireBytes: Uint8Array,
  blockhash: Blockhash,
): Uint8Array {
  const transaction = getTransactionDecoder().decode(wireBytes);
  const message = getCompiledTransactionMessageDecoder().decode(
    transaction.messageBytes,
  );
  const messageBytes = getCompiledTransactionMessageEncoder().encode({
    ...message,
    lifetimeToken: blockhash,
  }) as TransactionMessageBytes;
  return new Uint8Array(
    getTransactionEncoder().encode({ ...transaction, messageBytes }),
  );
}

function hexToBytes(hex: string): Uint8Array {
  const digits = hex.startsWith("0x") ? hex.slice(2) : hex;
  return new Uint8Array(getBase16Encoder().encode(digits));
}

function bytesToHex(bytes: Uint8Array): string {
  return getBase16Decoder().decode(bytes);
}

/**
 * A sequence as serde encodes Solana's short vectors: the compact-u16 length
 * bytes, followed by the elements.
 */
type ShortVec<T> = [number[], ...T[]];

/** The serde JSON form of a legacy Solana transaction. */
export type LegacyJsonTransaction = {
  signatures: ShortVec<number[]>;
  message: {
    header: {
      numRequiredSignatures: number;
      numReadonlySignedAccounts: number;
      numReadonlyUnsignedAccounts: number;
    };
    accountKeys: ShortVec<number[]>;
    recentBlockhash: number[];
    instructions: ShortVec<{
      programIdIndex: number;
      accounts: ShortVec<number>;
      data: ShortVec<number>;
    }>;
  };
};

function legacyJsonToWire({
  signatures,
  message,
}: LegacyJsonTransaction): Uint8Array {
  const { header, accountKeys, recentBlockhash, instructions } = message;
  const [instructionCount, ...instructionList] = instructions;
  // The JSON short vectors already carry their length prefix, so the wire
  // format is the fields flattened in order.
  return Uint8Array.from([
    ...signatures.flat(),
    header.numRequiredSignatures,
    header.numReadonlySignedAccounts,
    header.numReadonlyUnsignedAccounts,
    ...accountKeys.flat(),
    ...recentBlockhash,
    ...instructionCount,
    ...instructionList.flatMap(({ programIdIndex, accounts, data }) => [
      programIdIndex,
      ...accounts.flat(),
      ...data.flat(),
    ]),
  ]);
}

function wireToLegacyJson(wireBytes: Uint8Array): LegacyJsonTransaction {
  const transaction = getTransactionDecoder().decode(wireBytes);
  const message = getCompiledTransactionMessageDecoder().decode(
    transaction.messageBytes,
  );
  if (message.version !== "legacy") {
    throw new Error(
      `expected the wallet to return a legacy transaction, found version ${message.version}`,
    );
  }
  const addressEncoder = getAddressEncoder();
  return {
    signatures: toShortVec(
      Object.values(transaction.signatures).map((signature) =>
        signature ? Array.from(signature) : new Array(SIGNATURE_LENGTH).fill(0),
      ),
    ),
    message: {
      header: {
        numRequiredSignatures: message.header.numSignerAccounts,
        numReadonlySignedAccounts: message.header.numReadonlySignerAccounts,
        numReadonlyUnsignedAccounts:
          message.header.numReadonlyNonSignerAccounts,
      },
      accountKeys: toShortVec(
        message.staticAccounts.map((account: Address) =>
          Array.from(addressEncoder.encode(account)),
        ),
      ),
      recentBlockhash: Array.from(
        getBase58Encoder().encode(message.lifetimeToken),
      ),
      instructions: toShortVec(
        message.instructions.map((instruction) => ({
          programIdIndex: instruction.programAddressIndex,
          accounts: toShortVec([...(instruction.accountIndices ?? [])]),
          data: toShortVec(Array.from(instruction.data ?? [])),
        })),
      ),
    },
  };
}

function toShortVec<T>(members: T[]): ShortVec<T> {
  return [encodeShortVecLength(members.length), ...members];
}

function encodeShortVecLength(length: number): number[] {
  const encoded: number[] = [];
  let remaining = length;
  do {
    let byte = remaining & 0x7f;
    remaining >>= 7;
    if (remaining > 0) {
      // Continuation bit: more length bytes follow.
      byte |= 0x80;
    }
    encoded.push(byte);
  } while (remaining > 0);
  return encoded;
}
