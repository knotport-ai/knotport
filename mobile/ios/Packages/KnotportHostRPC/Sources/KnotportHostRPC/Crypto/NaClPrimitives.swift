import CryptoKit
import Foundation

/// Pure-Swift NaCl primitives (HSalsa20, XSalsa20, Poly1305, `crypto_secretbox`, `crypto_box_beforenm`)
/// matching TweetNaCl / libsodium byte-for-byte so `KnotportHostRPC` has zero external C dependencies
/// while staying 100% wire-compatible with Knotport Desktop's E2EE v2 key derivation and fallback cipher.
public enum NaClPrimitives {
    public static let keyLength = 32
    public static let nonceLength = 24
    public static let macLength = 16

    // "expand 32-byte k" in little-endian UInt32 words
    private static let sigma0: UInt32 = 0x6170_7865
    private static let sigma1: UInt32 = 0x3320_646e
    private static let sigma2: UInt32 = 0x7962_2d32
    private static let sigma3: UInt32 = 0x6b20_6574

    /// Computes NaCl `crypto_box_beforenm(peerPublicKey, ourPrivateKey)`:
    /// `HSalsa20(X25519(ourPrivateKey, peerPublicKey), 16 zero bytes)`.
    public static func boxBefore(
        ourPrivateKey: Curve25519.KeyAgreement.PrivateKey,
        peerPublicKey: Curve25519.KeyAgreement.PublicKey
    ) throws -> Data {
        let shared = try ourPrivateKey.sharedSecretFromKeyAgreement(with: peerPublicKey)
        let rawShared = shared.withUnsafeBytes { Data($0) }
        return hsalsa20(key: rawShared, input: Data(repeating: 0, count: 16))
    }

    /// HSalsa20 core function (32-byte key, 16-byte input -> 32-byte subkey).
    public static func hsalsa20(key: Data, input: Data) -> Data {
        precondition(key.count == 32, "HSalsa20 requires a 32-byte key")
        precondition(input.count == 16, "HSalsa20 requires a 16-byte input")

        let k = Array(key)
        let n = Array(input)

        var x0 = sigma0
        var x1 = loadLE32(k, 0)
        var x2 = loadLE32(k, 4)
        var x3 = loadLE32(k, 8)
        var x4 = loadLE32(k, 12)
        var x5 = sigma1
        var x6 = loadLE32(n, 0)
        var x7 = loadLE32(n, 4)
        var x8 = loadLE32(n, 8)
        var x9 = loadLE32(n, 12)
        var x10 = sigma2
        var x11 = loadLE32(k, 16)
        var x12 = loadLE32(k, 20)
        var x13 = loadLE32(k, 24)
        var x14 = loadLE32(k, 28)
        var x15 = sigma3

        salsa20Rounds(
            &x0, &x1, &x2, &x3,
            &x4, &x5, &x6, &x7,
            &x8, &x9, &x10, &x11,
            &x12, &x13, &x14, &x15
        )

        var out = [UInt8](repeating: 0, count: 32)
        storeLE32(&out, 0, x0)
        storeLE32(&out, 4, x5)
        storeLE32(&out, 8, x10)
        storeLE32(&out, 12, x15)
        storeLE32(&out, 16, x6)
        storeLE32(&out, 20, x7)
        storeLE32(&out, 24, x8)
        storeLE32(&out, 28, x9)
        return Data(out)
    }

    /// Seals plaintext with XSalsa20-Poly1305 (`crypto_secretbox`), returning `[16-byte MAC][ciphertext]`.
    public static func secretboxSeal(message: Data, nonce: Data, key: Data) -> Data {
        precondition(key.count == keyLength, "secretbox requires a 32-byte key")
        precondition(nonce.count == nonceLength, "secretbox requires a 24-byte nonce")

        let subkey = hsalsa20(key: key, input: Data(nonce.prefix(16)))
        let subNonce = Data(nonce.suffix(8))

        let block0 = salsa20Block(key: subkey, nonce: subNonce, counter: 0)
        let polyKey = Data(block0.prefix(32))

        let msgBytes = Array(message)
        var ciphertext = [UInt8](repeating: 0, count: msgBytes.count)

        // First up to 32 bytes of message XOR with bytes 32..<64 of block 0.
        let firstChunk = min(32, msgBytes.count)
        for i in 0..<firstChunk {
            ciphertext[i] = msgBytes[i] ^ block0[32 + i]
        }

        // Remaining bytes XOR with block 1, 2, ...
        var offset = firstChunk
        var counter: UInt64 = 1
        while offset < msgBytes.count {
            let block = salsa20Block(key: subkey, nonce: subNonce, counter: counter)
            let count = min(64, msgBytes.count - offset)
            for i in 0..<count {
                ciphertext[offset + i] = msgBytes[offset + i] ^ block[i]
            }
            offset += count
            counter &+= 1
        }

        let ciphertextData = Data(ciphertext)
        let mac = poly1305MAC(message: ciphertextData, key: polyKey)

        var result = Data(capacity: macLength + ciphertext.count)
        result.append(mac)
        result.append(ciphertextData)
        return result
    }

    /// Opens an XSalsa20-Poly1305 box (`[16-byte MAC][ciphertext]`). Returns `nil` on authentication failure.
    public static func secretboxOpen(box: Data, nonce: Data, key: Data) -> Data? {
        precondition(key.count == keyLength, "secretbox requires a 32-byte key")
        precondition(nonce.count == nonceLength, "secretbox requires a 24-byte nonce")
        guard box.count >= macLength else {
            return nil
        }

        let providedMAC = Data(box.prefix(macLength))
        let ciphertextData = Data(box.dropFirst(macLength))

        let subkey = hsalsa20(key: key, input: Data(nonce.prefix(16)))
        let subNonce = Data(nonce.suffix(8))

        let block0 = salsa20Block(key: subkey, nonce: subNonce, counter: 0)
        let polyKey = Data(block0.prefix(32))

        let expectedMAC = poly1305MAC(message: ciphertextData, key: polyKey)
        guard constantTimeEqual(providedMAC, expectedMAC) else {
            return nil
        }

        let ctBytes = Array(ciphertextData)
        var plaintext = [UInt8](repeating: 0, count: ctBytes.count)

        let firstChunk = min(32, ctBytes.count)
        for i in 0..<firstChunk {
            plaintext[i] = ctBytes[i] ^ block0[32 + i]
        }

        var offset = firstChunk
        var counter: UInt64 = 1
        while offset < ctBytes.count {
            let block = salsa20Block(key: subkey, nonce: subNonce, counter: counter)
            let count = min(64, ctBytes.count - offset)
            for i in 0..<count {
                plaintext[offset + i] = ctBytes[offset + i] ^ block[i]
            }
            offset += count
            counter &+= 1
        }

        return Data(plaintext)
    }

    /// Computes RFC 8439 / NaCl Poly1305 16-byte MAC using 26-bit limbs (no overflow, constant-time reduction).
    public static func poly1305MAC(message: Data, key: Data) -> Data {
        precondition(key.count == 32, "Poly1305 requires a 32-byte one-time key")
        let k = Array(key)

        // Load r (bytes 0..15) with RFC 8439 clamping into five 26-bit limbs.
        let t0 = UInt64(loadLE32(k, 0))
        let t1 = UInt64(loadLE32(k, 4))
        let t2 = UInt64(loadLE32(k, 8))
        let t3 = UInt64(loadLE32(k, 12))

        let r0 = t0 & 0x03ff_ffff
        let r1 = ((t0 >> 26) | (t1 << 6)) & 0x03ff_ff03
        let r2 = ((t1 >> 20) | (t2 << 12)) & 0x03ff_c0ff
        let r3 = ((t2 >> 14) | (t3 << 18)) & 0x03f0_3fff
        let r4 = (t3 >> 8) & 0x000f_ffff

        let s1 = r1 * 5
        let s2 = r2 * 5
        let s3 = r3 * 5
        let s4 = r4 * 5

        var h0: UInt64 = 0
        var h1: UInt64 = 0
        var h2: UInt64 = 0
        var h3: UInt64 = 0
        var h4: UInt64 = 0

        let bytes = Array(message)
        var offset = 0
        while offset < bytes.count {
            let remaining = bytes.count - offset
            let chunkLen = min(16, remaining)
            var block = [UInt8](repeating: 0, count: 17)
            for i in 0..<chunkLen {
                block[i] = bytes[offset + i]
            }
            block[chunkLen] = 1
            offset += chunkLen

            let b0 = UInt64(loadLE32(block, 0))
            let b1 = UInt64(loadLE32(block, 4))
            let b2 = UInt64(loadLE32(block, 8))
            let b3 = UInt64(loadLE32(block, 12))
            let hibit = UInt64(block[16]) << 24

            h0 += b0 & 0x03ff_ffff
            h1 += ((b0 >> 26) | (b1 << 6)) & 0x03ff_ffff
            h2 += ((b1 >> 20) | (b2 << 12)) & 0x03ff_ffff
            h3 += ((b2 >> 14) | (b3 << 18)) & 0x03ff_ffff
            h4 += (b3 >> 8) | hibit

            let d0 = h0 * r0 + h1 * s4 + h2 * s3 + h3 * s2 + h4 * s1
            var d1 = h0 * r1 + h1 * r0 + h2 * s4 + h3 * s3 + h4 * s2
            var d2 = h0 * r2 + h1 * r1 + h2 * r0 + h3 * s4 + h4 * s3
            var d3 = h0 * r3 + h1 * r2 + h2 * r1 + h3 * r0 + h4 * s4
            var d4 = h0 * r4 + h1 * r3 + h2 * r2 + h3 * r1 + h4 * r0

            var c = d0 >> 26; h0 = d0 & 0x03ff_ffff
            d1 += c; c = d1 >> 26; h1 = d1 & 0x03ff_ffff
            d2 += c; c = d2 >> 26; h2 = d2 & 0x03ff_ffff
            d3 += c; c = d3 >> 26; h3 = d3 & 0x03ff_ffff
            d4 += c; c = d4 >> 26; h4 = d4 & 0x03ff_ffff
            h0 += c * 5; c = h0 >> 26; h0 &= 0x03ff_ffff
            h1 += c
        }

        // Final full carry
        var c = h1 >> 26; h1 &= 0x03ff_ffff
        h2 += c; c = h2 >> 26; h2 &= 0x03ff_ffff
        h3 += c; c = h3 >> 26; h3 &= 0x03ff_ffff
        h4 += c; c = h4 >> 26; h4 &= 0x03ff_ffff
        h0 += c * 5; c = h0 >> 26; h0 &= 0x03ff_ffff
        h1 += c

        // Compute h + 5 - 2^130
        var g0 = h0 + 5; c = g0 >> 26; g0 &= 0x03ff_ffff
        var g1 = h1 + c; c = g1 >> 26; g1 &= 0x03ff_ffff
        var g2 = h2 + c; c = g2 >> 26; g2 &= 0x03ff_ffff
        var g3 = h3 + c; c = g3 >> 26; g3 &= 0x03ff_ffff
        let g4 = (h4 + c) &- (1 << 26)

        // Select h if h < p, or g if h >= p
        let mask = (g4 >> 63) &- 1
        g0 &= mask; g1 &= mask; g2 &= mask; g3 &= mask
        let invMask = ~mask
        h0 = (h0 & invMask) | g0
        h1 = (h1 & invMask) | g1
        h2 = (h2 & invMask) | g2
        h3 = (h3 & invMask) | g3
        h4 = (h4 & invMask) | (g4 & mask)

        // Reassemble 128-bit h into four 32-bit words and add pad s (bytes 16..31)
        var f0 = (h0 | (h1 << 26)) & 0xffff_ffff
        var f1 = ((h1 >> 6) | (h2 << 20)) & 0xffff_ffff
        var f2 = ((h2 >> 12) | (h3 << 14)) & 0xffff_ffff
        var f3 = ((h3 >> 18) | (h4 << 8)) & 0xffff_ffff

        f0 += UInt64(loadLE32(k, 16))
        f1 += UInt64(loadLE32(k, 20)) + (f0 >> 32)
        f2 += UInt64(loadLE32(k, 24)) + (f1 >> 32)
        f3 += UInt64(loadLE32(k, 28)) + (f2 >> 32)

        var tag = [UInt8](repeating: 0, count: 16)
        storeLE32(&tag, 0, UInt32(truncatingIfNeeded: f0))
        storeLE32(&tag, 4, UInt32(truncatingIfNeeded: f1))
        storeLE32(&tag, 8, UInt32(truncatingIfNeeded: f2))
        storeLE32(&tag, 12, UInt32(truncatingIfNeeded: f3))
        return Data(tag)
    }

    public static func constantTimeEqual(_ lhs: Data, _ rhs: Data) -> Bool {
        guard lhs.count == rhs.count else { return false }
        var diff: UInt8 = 0
        for (a, b) in zip(lhs, rhs) {
            diff |= a ^ b
        }
        return diff == 0
    }

    private static func salsa20Block(key: Data, nonce: Data, counter: UInt64) -> [UInt8] {
        let k = Array(key)
        let n = Array(nonce)

        let j0 = sigma0
        let j1 = loadLE32(k, 0)
        let j2 = loadLE32(k, 4)
        let j3 = loadLE32(k, 8)
        let j4 = loadLE32(k, 12)
        let j5 = sigma1
        let j6 = loadLE32(n, 0)
        let j7 = loadLE32(n, 4)
        let j8 = UInt32(truncatingIfNeeded: counter)
        let j9 = UInt32(truncatingIfNeeded: counter >> 32)
        let j10 = sigma2
        let j11 = loadLE32(k, 16)
        let j12 = loadLE32(k, 20)
        let j13 = loadLE32(k, 24)
        let j14 = loadLE32(k, 28)
        let j15 = sigma3

        var x0 = j0, x1 = j1, x2 = j2, x3 = j3
        var x4 = j4, x5 = j5, x6 = j6, x7 = j7
        var x8 = j8, x9 = j9, x10 = j10, x11 = j11
        var x12 = j12, x13 = j13, x14 = j14, x15 = j15

        salsa20Rounds(
            &x0, &x1, &x2, &x3,
            &x4, &x5, &x6, &x7,
            &x8, &x9, &x10, &x11,
            &x12, &x13, &x14, &x15
        )

        var out = [UInt8](repeating: 0, count: 64)
        storeLE32(&out, 0, x0 &+ j0)
        storeLE32(&out, 4, x1 &+ j1)
        storeLE32(&out, 8, x2 &+ j2)
        storeLE32(&out, 12, x3 &+ j3)
        storeLE32(&out, 16, x4 &+ j4)
        storeLE32(&out, 20, x5 &+ j5)
        storeLE32(&out, 24, x6 &+ j6)
        storeLE32(&out, 28, x7 &+ j7)
        storeLE32(&out, 32, x8 &+ j8)
        storeLE32(&out, 36, x9 &+ j9)
        storeLE32(&out, 40, x10 &+ j10)
        storeLE32(&out, 44, x11 &+ j11)
        storeLE32(&out, 48, x12 &+ j12)
        storeLE32(&out, 52, x13 &+ j13)
        storeLE32(&out, 56, x14 &+ j14)
        storeLE32(&out, 60, x15 &+ j15)
        return out
    }

    @inline(__always)
    private static func salsa20Rounds(
        _ x0: inout UInt32, _ x1: inout UInt32, _ x2: inout UInt32, _ x3: inout UInt32,
        _ x4: inout UInt32, _ x5: inout UInt32, _ x6: inout UInt32, _ x7: inout UInt32,
        _ x8: inout UInt32, _ x9: inout UInt32, _ x10: inout UInt32, _ x11: inout UInt32,
        _ x12: inout UInt32, _ x13: inout UInt32, _ x14: inout UInt32, _ x15: inout UInt32
    ) {
        for _ in 0..<10 {
            // Column round
            quarterRound(&x0, &x4, &x8, &x12)
            quarterRound(&x5, &x9, &x13, &x1)
            quarterRound(&x10, &x14, &x2, &x6)
            quarterRound(&x15, &x3, &x7, &x11)
            // Row round
            quarterRound(&x0, &x1, &x2, &x3)
            quarterRound(&x5, &x6, &x7, &x4)
            quarterRound(&x10, &x11, &x8, &x9)
            quarterRound(&x15, &x12, &x13, &x14)
        }
    }

    @inline(__always)
    private static func quarterRound(
        _ a: inout UInt32,
        _ b: inout UInt32,
        _ c: inout UInt32,
        _ d: inout UInt32
    ) {
        b ^= rotl32(a &+ d, 7)
        c ^= rotl32(b &+ a, 9)
        d ^= rotl32(c &+ b, 13)
        a ^= rotl32(d &+ c, 18)
    }

    @inline(__always)
    private static func rotl32(_ x: UInt32, _ n: UInt32) -> UInt32 {
        (x << n) | (x >> (32 - n))
    }

    @inline(__always)
    private static func loadLE32(_ bytes: [UInt8], _ offset: Int) -> UInt32 {
        UInt32(bytes[offset])
            | (UInt32(bytes[offset + 1]) << 8)
            | (UInt32(bytes[offset + 2]) << 16)
            | (UInt32(bytes[offset + 3]) << 24)
    }

    @inline(__always)
    private static func storeLE32(_ bytes: inout [UInt8], _ offset: Int, _ value: UInt32) {
        bytes[offset] = UInt8(truncatingIfNeeded: value)
        bytes[offset + 1] = UInt8(truncatingIfNeeded: value >> 8)
        bytes[offset + 2] = UInt8(truncatingIfNeeded: value >> 16)
        bytes[offset + 3] = UInt8(truncatingIfNeeded: value >> 24)
    }
}
