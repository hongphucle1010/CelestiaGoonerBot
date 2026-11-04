const encoder = new TextEncoder();

function hexToBytes(hex: string): Uint8Array | null {
	if (!/^(?:[0-9a-fA-F]{2})+$/.test(hex)) return null;
	const bytes = new Uint8Array(hex.length / 2);
	for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
	return bytes;
}

/**
 * Checks Discord's Ed25519 signature over `timestamp + body`
 * (headers X-Signature-Ed25519 and X-Signature-Timestamp). Any malformed input is a failure.
 */
export async function verifyDiscordSignature(
	publicKeyHex: string,
	signatureHex: string | null,
	timestamp: string | null,
	body: string,
): Promise<boolean> {
	if (!signatureHex || !timestamp) return false;
	const publicKey = hexToBytes(publicKeyHex);
	const signature = hexToBytes(signatureHex);
	if (!publicKey || publicKey.length !== 32 || !signature || signature.length !== 64) return false;
	try {
		const key = await crypto.subtle.importKey("raw", publicKey, { name: "Ed25519" }, false, ["verify"]);
		return await crypto.subtle.verify({ name: "Ed25519" }, key, signature, encoder.encode(timestamp + body));
	} catch {
		return false;
	}
}
