import { expect, test } from "bun:test";
import { compactU16, keypairFromSeed, memoTransaction, memoV2, parseMemos, receiptCluster } from "../src/receipt.ts";

test("invalid memo counts cannot be rounded, truncated, or interpreted as older wins", () => {
  const hash = "b".repeat(64);
  const memo = memoV2(hash, "example", "123456", 4, 3, 2);
  expect(parseMemos(memo)).toHaveLength(1);
  expect(parseMemos(memo + "0000")).toEqual([]);
  expect(parseMemos(memo.slice(0, -1) + "4")).toEqual([]);
  for (const off of [-1, 1.2, NaN, 10000]) expect(() => memoV2(hash, "example", "123456", 4, off, 0)).toThrow();
});

test("reject invalid compact lengths and malformed RPC block hashes before signing", () => {
  for (const value of [-1, 65_536, 0.1]) expect(() => compactU16(value)).toThrow();
  expect(compactU16(65_535)).toEqual([255, 255, 3]);
  const kp = keypairFromSeed(new Uint8Array(32).fill(3));
  expect(() => memoTransaction(kp, "sample", "11111")).toThrow("32-byte");
});

test("only use the RPC host to identify a cluster", () => {
  expect(receiptCluster()).toBe("devnet");
  expect(receiptCluster("https://example.org/mainnet-beta")).toBe("custom");
  expect(receiptCluster("https://api.mainnet-beta.solana.com")).toBe("mainnet-beta");
});
