import { describe, expect, it } from "vitest";
import type { Blockhash } from "@solana/kit";
import {
  decodeTransactionPayload,
  encodeTransactionPayload,
  inspectTransaction,
  setRecentBlockhash,
} from "./codec";

// A 1 lamport transfer from GmaDrppBC7P5ARKV8g3djiwP89vz1jLK23V2GBjuAEGB with
// blockhash [3; 32], as txtx encodes it. The unsigned v1 transaction is pinned
// by `v1_wire_format_matches_supervisor_ui_fixture` in txtx's SVM addon.
const MESSAGE_V1 =
  "810100010c00000003030303030303030303030303030303030303030303030303030303030303030103ea4a6c63e29c520abef5507b132ec5f9954776aebebe7b92421eea691446d22c02020202020202020202020202020202020202020202020202020202020202020000000000000000000000000000000000000000000000000000000000000000400d03000000000402020c000001020000000100000000000000";
const SIGNATURE_V1 =
  "2bd2cca16984a90142412f826edc6160c3dfa67884b7a4817f646089f6d92ee8c50815d5937675ffbffd52aef3077b104385172f6ed855946ff94e0f82f44309";
const UNSIGNED_V1 = MESSAGE_V1 + "00".repeat(64);
const SIGNED_V1 = MESSAGE_V1 + SIGNATURE_V1;

const MESSAGE_LEGACY =
  "01000103ea4a6c63e29c520abef5507b132ec5f9954776aebebe7b92421eea691446d22c02020202020202020202020202020202020202020202020202020202020202020000000000000000000000000000000000000000000000000000000000000000030303030303030303030303030303030303030303030303030303030303030301020200010c020000000100000000000000";
const SIGNATURE_LEGACY =
  "98ca6d4790eb99310b3ed0d8d3ce3a29c2c348d0c351794063eab8fc2216d48f3eac38ddb3b1813f75898681f87eb3a61a9fbf2dd982a3c2b4ecdab9cb43ba0d";
const SIGNED_LEGACY = "01" + SIGNATURE_LEGACY + MESSAGE_LEGACY;

// The same legacy transaction as txtx versions before v1 support send it:
// hex-encoded serde JSON.
const legacyJson = (signature: number[]) =>
  JSON.stringify({
    signatures: [[1], signature],
    message: {
      header: {
        numRequiredSignatures: 1,
        numReadonlySignedAccounts: 0,
        numReadonlyUnsignedAccounts: 1,
      },
      accountKeys: [
        [3],
        hexToNumbers(MESSAGE_LEGACY.slice(8, 72)),
        new Array(32).fill(2),
        new Array(32).fill(0),
      ],
      recentBlockhash: new Array(32).fill(3),
      instructions: [
        [1],
        {
          programIdIndex: 2,
          accounts: [[2], 0, 1],
          data: [[12], 2, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0],
        },
      ],
    },
  });

function hexToNumbers(hex: string): number[] {
  return (hex.match(/../g) ?? []).map((byte) => parseInt(byte, 16));
}
function toHex(bytes: Uint8Array | string): string {
  const data =
    typeof bytes === "string" ? new TextEncoder().encode(bytes) : bytes;
  return Array.from(data, (byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  );
}

describe("svm transaction codec", () => {
  it("reads the version and signing state of wire-format transactions", () => {
    const unsigned = decodeTransactionPayload("0x" + UNSIGNED_V1);
    expect(unsigned.encoding).toBe("wire");
    expect(inspectTransaction(unsigned.wireBytes)).toEqual({
      version: 1,
      isPartiallySigned: false,
    });

    const signed = decodeTransactionPayload(SIGNED_V1);
    expect(inspectTransaction(signed.wireBytes)).toEqual({
      version: 1,
      isPartiallySigned: true,
    });

    const legacy = decodeTransactionPayload(SIGNED_LEGACY);
    expect(inspectTransaction(legacy.wireBytes)).toEqual({
      version: "legacy",
      isPartiallySigned: true,
    });
  });

  it("replaces only the blockhash of a v1 transaction", () => {
    const { wireBytes } = decodeTransactionPayload(UNSIGNED_V1);
    // Base58 of 32 bytes of 0x04.
    const blockhash =
      "GgBaCs3NCBuZN12kCJgAW63ydqohFkHEdfdEXBPzLHq" as Blockhash;

    const refreshed = toHex(setRecentBlockhash(wireBytes, blockhash));

    expect(refreshed).toBe(
      UNSIGNED_V1.replace("03".repeat(32), "04".repeat(32)),
    );
    expect(toHex(wireBytes)).toBe(UNSIGNED_V1);
  });

  it("returns signed wire-format transactions as hex", () => {
    const { wireBytes, encoding } = decodeTransactionPayload(SIGNED_V1);
    expect(encodeTransactionPayload(wireBytes, encoding)).toBe(SIGNED_V1);
  });

  it("converts legacy JSON payloads to the wire format and back", () => {
    const signature = hexToNumbers(SIGNATURE_LEGACY);
    const unsignedJson = legacyJson(new Array(64).fill(0));

    const unsigned = decodeTransactionPayload(toHex(unsignedJson));
    expect(unsigned.encoding).toBe("legacyJson");
    expect(toHex(unsigned.wireBytes)).toBe(
      "01" + "00".repeat(64) + MESSAGE_LEGACY,
    );
    expect(inspectTransaction(unsigned.wireBytes)).toEqual({
      version: "legacy",
      isPartiallySigned: false,
    });

    // The wallet returns the signed wire format; the runbook expects JSON back.
    const signedWire = Uint8Array.from(hexToNumbers(SIGNED_LEGACY));
    expect(encodeTransactionPayload(signedWire, "legacyJson")).toBe(
      toHex(legacyJson(signature)),
    );
  });
});
